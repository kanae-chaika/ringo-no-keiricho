// ファイルの保存（保存形式.md 6章「保存」）と、作りかけの帳簿の片づけ。中身は文字列のまま扱い、JSON として解釈しない。
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use crate::paths::{resolve_inside, YearFolders};

// 年度のフォルダの中のファイルを1つ消す（作りかけの帳簿の片づけ）。外は resolve で断る。
pub fn remove_file(folders: &YearFolders, folder: &str, relative: &str) -> Result<(), String> {
    let resolved = folders.resolve(folder, relative)?;
    fs::remove_file(&resolved).map_err(|error| format!("ファイルを消せません（{relative}）: {error}"))
}

// 空の年度のフォルダを消し、読み書きできる一覧からも外す。中身があるときは OS が断る（中身ごとは消さない）。
pub fn remove_empty_year_folder(folders: &YearFolders, folder: &str) -> Result<(), String> {
    let resolved = folders.resolve_folder(folder)?;
    fs::remove_dir(&resolved).map_err(|error| format!("帳簿を消せません（{folder}）: {error}"))?;
    folders.forget(folder)
}

// 年度のフォルダの直下（relative が None）か、中のフォルダ（backups など）の直下の、（名前、フォルダか）の一覧。名前の順に返す。
// 外は resolve で断る。無い中のフォルダは、空の一覧にする（作らない）。
pub fn list_dir(folders: &YearFolders, folder: &str, relative: Option<&str>) -> Result<Vec<(String, bool)>, String> {
    let resolved = match relative {
        None => folders.resolve_folder(folder)?,
        Some(relative) => folders.resolve(folder, relative)?,
    };
    let cannot_read = |error: std::io::Error| format!("フォルダを読めません（{}）: {error}", relative.unwrap_or(folder));
    let entries = match fs::read_dir(&resolved) {
        Ok(entries) => entries,
        Err(error) if relative.is_some() && error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(cannot_read(error)),
    };
    let mut items = Vec::new();
    for entry in entries {
        let entry = entry.map_err(cannot_read)?;
        let is_directory = entry.file_type().map_err(cannot_read)?.is_dir();
        items.push((entry.file_name().to_string_lossy().into_owned(), is_directory));
    }
    items.sort();
    Ok(items)
}

// 年度のフォルダの中のファイルに保存する。外は resolve で断る。
// 中のフォルダ（backups/<名前>/ など。保存形式.md 1章・6章）を指していて、そのフォルダが無ければ作ってから書く。
pub fn save_text(folders: &YearFolders, folder: &str, relative: &str, text: &str, device_id: &str) -> Result<(), String> {
    // 端末の ID が正しくないときは、フォルダも作らない
    if !is_safe_device_id(device_id) {
        return Err(format!("端末の ID の形が正しくありません: {device_id}"));
    }
    let root = folders.resolve_folder(folder)?;
    let resolved = resolve_inside(&root, relative)?;
    // 年度のフォルダそのものを指すとき（中のシンボリックリンクが年度のフォルダを指すなど）は断る。
    // 一時ファイルは保存先と同じフォルダに作るので、そのまま進むと年度のフォルダの外（親のフォルダ）に書いてしまう。
    if resolved == root {
        return Err(format!("帳簿そのものを指しています: {relative}"));
    }
    if let Some(parent) = resolved.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("フォルダを作れません（{relative}）: {error}"))?;
    }
    save_atomic(&resolved, text, device_id)
}

// 同じフォルダの一時ファイル（`<ファイル名>.tmp-<端末の ID>`）に書く → fsync → 元のファイルと差し替える。
pub fn save_atomic(path: &Path, text: &str, device_id: &str) -> Result<(), String> {
    if !is_safe_device_id(device_id) {
        return Err(format!("端末の ID の形が正しくありません: {device_id}"));
    }
    save_atomic_with(path, text, &format!("tmp-{device_id}"), |_| {})
}

// 一時ファイルの名前は `<ファイル名>.<tmp_suffix>`。
// before_rename は、差し替えの直前に一時ファイルのパスを受け取る（テストで途中の状態を見るため）。
pub fn save_atomic_with(
    path: &Path,
    text: &str,
    tmp_suffix: &str,
    before_rename: impl FnOnce(&Path),
) -> Result<(), String> {
    let temp = temp_path(path, tmp_suffix)?;
    let written = remove_leftover(&temp)
        .and_then(|()| open_new(&temp).map_err(|error| cannot_create(&temp, &error)))
        .and_then(|file| write_and_sync(file, &temp, text));
    if let Err(error) = written {
        let _ = fs::remove_file(&temp);
        return Err(error);
    }
    before_rename(&temp);
    replace(&temp, path)
}

// 一時ファイルと同じ名前のものが既にあっても消さずに、`<ファイル名>.<tmp_suffix>-2`、`-3`… と名前を変えて作る。
// 書くのは保存先と、自分で作った一時ファイルだけにしたいときに使う（保存の窓で選んだ場所への書き出し）。
pub(crate) fn save_atomic_new_temp(path: &Path, text: &str, tmp_suffix: &str) -> Result<(), String> {
    let (temp, file) = create_unused_temp(path, tmp_suffix)?;
    if let Err(error) = write_and_sync(file, path, text) {
        let _ = fs::remove_file(&temp);
        return Err(error);
    }
    replace(&temp, path)
}

// save_atomic_new_temp と同じく自分で作った一時ファイルに書いてから差し替えるが、中身は write_temp が一時ファイルの場所へ書く
// （PDF のように、ほかの仕組みがファイルへ直に書くとき）。write_temp が失敗したら、一時ファイルを残さない。
pub(crate) fn replace_with_new_temp(path: &Path, tmp_suffix: &str, write_temp: impl FnOnce(&Path) -> Result<(), String>) -> Result<(), String> {
    let (temp, file) = create_unused_temp(path, tmp_suffix)?;
    drop(file);
    if let Err(error) = write_temp(&temp) {
        let _ = fs::remove_file(&temp);
        return Err(error);
    }
    replace(&temp, path)
}

// 一時ファイルの名前に入るので、英数字と `_` だけを許す（`/` や `..` で別の場所を指させない）。
fn is_safe_device_id(device_id: &str) -> bool {
    !device_id.is_empty() && device_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn temp_path(path: &Path, tmp_suffix: &str) -> Result<PathBuf, String> {
    let name = path
        .file_name()
        .ok_or_else(|| format!("ファイルの名前がありません: {}", path.display()))?;
    let mut temp_name = name.to_os_string();
    temp_name.push(".");
    temp_name.push(tmp_suffix);
    Ok(path.with_file_name(temp_name))
}

// 前の保存が途中で止まって残った一時ファイルを消す。リンクなら、指す先ではなくリンクそのものが消える。
fn remove_leftover(temp: &Path) -> Result<(), String> {
    match fs::remove_file(temp) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("残っている一時ファイルを消せません（{}）: {error}", temp.display())),
    }
}

// 名前が既にあるものだけ次の番号へ進む。ほかの理由で作れないときは、番号を変えても作れないので失敗にする。
fn create_unused_temp(path: &Path, tmp_suffix: &str) -> Result<(PathBuf, File), String> {
    let mut number: u64 = 1;
    loop {
        let suffix = if number == 1 { tmp_suffix.to_string() } else { format!("{tmp_suffix}-{number}") };
        let temp = temp_path(path, &suffix)?;
        match open_new(&temp) {
            Ok(file) => return Ok((temp, file)),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => number += 1,
            Err(error) => return Err(cannot_create(path, &error)),
        }
    }
}

// 既にあるものを開かずに、新しく作る。一時ファイルの位置にリンクが置かれていても、その先へは書かない。
fn open_new(temp: &Path) -> std::io::Result<File> {
    OpenOptions::new().write(true).create_new(true).open(temp)
}

fn cannot_create(display_path: &Path, error: &std::io::Error) -> String {
    format!("一時ファイルを作れません（{}）: {error}", display_path.display())
}

fn write_and_sync(mut file: File, display_path: &Path, text: &str) -> Result<(), String> {
    file.write_all(text.as_bytes())
        .map_err(|error| format!("一時ファイルに書けません（{}）: {error}", display_path.display()))?;
    file.sync_all()
        .map_err(|error| format!("一時ファイルをディスクへ書き出せません（{}）: {error}", display_path.display()))
}

// 一時ファイルを保存先と差し替える。差し替えられなければ、一時ファイルを残さない。
fn replace(temp: &Path, path: &Path) -> Result<(), String> {
    fs::rename(temp, path).map_err(|error| {
        let _ = fs::remove_file(temp);
        format!("ファイルを差し替えられません（{}）: {error}", path.display())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_output_path_on_write_failure() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let read_only = File::open(file.path()).unwrap();
        let target = Path::new("output.csv");

        let error = write_and_sync(read_only, target, "見本").unwrap_err();

        assert!(error.starts_with("一時ファイルに書けません（output.csv）: "), "{error}");
    }

    #[cfg(unix)]
    #[test]
    fn reports_output_path_on_sync_failure() {
        use std::os::fd::OwnedFd;
        use std::os::unix::net::UnixStream;

        // ソケットへは書けるが、ファイルと違いディスクには同期できない。
        let (sender, _receiver) = UnixStream::pair().unwrap();
        let file = File::from(OwnedFd::from(sender));
        let target = Path::new("output.csv");

        let error = write_and_sync(file, target, "見本").unwrap_err();

        assert!(error.starts_with("一時ファイルをディスクへ書き出せません（output.csv）: "), "{error}");
    }
}
