// 読み書きできる場所を、使う人が窓で選んだ（または OS から開く要求が来た）年度のフォルダの中に限る。
// 画面から渡されるのは、年度のフォルダの場所と、そこからの相対パス（区切りは `/`）。
// 例外は、保存の窓で選んだ CSV・PDF のファイル1つへの書き込みだけ（csv_export.rs・pdf_export.rs。書く先の決まりは export_file.rs）。
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use crate::storage::save_atomic_with;

// 年度のフォルダの拡張子（保存形式.md 1章）
const YEAR_FOLDER_EXTENSION: &str = "keiricho";
// 一覧のファイルの一時ファイルの名前の後ろ（`year-folders.txt.tmp`）
const LIST_TMP_SUFFIX: &str = "tmp";

// 相対パスを、年度のフォルダの中の実際のパスにする。外を指すときは断る。
// - 字面で断るもの: 空、絶対パス、`..`、`.`
// - 実際の場所で断るもの: シンボリックリンクで外へ出るもの
// まだないファイル（保存）は、いちばん深い既存の祖先で確かめる。
pub fn resolve_inside(root: &Path, relative: &str) -> Result<PathBuf, String> {
    if relative.is_empty() {
        return Err("パスが空です".to_string());
    }
    let relative_path = Path::new(relative);
    if !relative_path.components().all(|component| matches!(component, Component::Normal(_))) {
        return Err(format!("帳簿の中を指していません: {relative}"));
    }

    let canonical_root = canonicalize(root)?;
    let target = canonical_root.join(relative_path);
    let resolved = resolve_existing_part(&canonical_root, &target)?;
    if !resolved.starts_with(&canonical_root) {
        return Err(format!("帳簿の外を指しています: {relative}"));
    }
    Ok(resolved)
}

pub(crate) fn canonicalize(path: &Path) -> Result<PathBuf, String> {
    fs::canonicalize(path).map_err(|error| location_error(path, &error))
}

fn location_error(path: &Path, error: &std::io::Error) -> String {
    format!("場所を確かめられません（{}）: {error}", path.display())
}

enum FolderError {
    Io(std::io::Error),
    // 許した場所に、許したときとは別のものがある（名前の大文字と小文字だけを変えた・別の場所を指すリンクやファイルに置き換わった）
    Replaced(String),
    Rejected(String),
}

// 既にある部分を canonicalize し、まだない部分をその後ろにつなげる。
fn resolve_existing_part(canonical_root: &Path, target: &Path) -> Result<PathBuf, String> {
    let mut missing: Vec<&std::ffi::OsStr> = Vec::new();
    let mut current = target;
    loop {
        if fs::symlink_metadata(current).is_ok() {
            // 指す先がないシンボリックリンクは、canonicalize が失敗するのでここで断る。
            let mut resolved = canonicalize(current)?;
            for name in missing.iter().rev() {
                resolved.push(name);
            }
            return Ok(resolved);
        }
        match (current.parent(), current.file_name()) {
            (Some(parent), Some(name)) if current != canonical_root => {
                missing.push(name);
                current = parent;
            }
            _ => return Err(format!("場所を確かめられません（{}）", target.display())),
        }
    }
}

// 読み書きできる年度のフォルダの一覧（canonicalize した場所）。
// 足すのは、窓で選んだときと OS から開く要求が来たときだけ（画面から渡された場所では足さない）。
// 一覧はファイル（1行に1つの場所）に残し、次の起動でも同じ範囲にする。
pub struct YearFolders {
    list_file: PathBuf,
    folders: Mutex<Vec<PathBuf>>,
}

impl YearFolders {
    // 一覧のファイルがまだない（初めて起動した）ときは、何も許していない。
    pub fn load(list_file: &Path) -> Result<Self, String> {
        let folders = match fs::read_to_string(list_file) {
            Ok(text) => text.lines().filter(|line| !line.is_empty()).map(PathBuf::from).collect(),
            Err(error) if error.kind() == ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(format!("読み書きできる帳簿の一覧を読めません: {error}")),
        };
        Ok(YearFolders { list_file: list_file.to_path_buf(), folders: Mutex::new(folders) })
    }

    // 既にあるフォルダだけを一覧に足す。画面へ返す場所（canonicalize したもの）を返す。
    pub fn grant(&self, path: &Path) -> Result<PathBuf, String> {
        let canonical = canonicalize(path)?;
        if !canonical.is_dir() {
            return Err(format!("帳簿の場所がフォルダではありません: {}", path.display()));
        }
        let Some(text) = canonical.to_str() else {
            return Err(format!("帳簿の場所に使えない文字があります: {}", path.display()));
        };
        // 一覧のファイルは1行に1つの場所なので、改行を含む場所は行を増やせてしまう。
        if text.contains(['\n', '\r']) {
            return Err(format!("帳簿の場所に改行があります: {}", path.display()));
        }
        let mut folders = self.lock()?;
        if !folders.contains(&canonical) {
            let mut next = folders.clone();
            next.push(canonical.clone());
            self.save(&next)?;
            *folders = next;
        }
        Ok(canonical)
    }

    // 一覧から外す。年度のフォルダの中身は消さない。
    pub fn forget(&self, folder: &str) -> Result<(), String> {
        let target = Path::new(folder);
        let mut folders = self.lock()?;
        if !folders.iter().any(|granted| granted == target) {
            return Ok(());
        }
        let next: Vec<PathBuf> = folders.iter().filter(|granted| *granted != target).cloned().collect();
        self.save(&next)?;
        *folders = next;
        Ok(())
    }

    // 渡された場所が一覧にあり、いま canonicalize しても同じ場所のときだけ受け付ける
    // （許したあとで別の場所を指すシンボリックリンクに置き換わったものは断る）。
    pub fn resolve_folder(&self, folder: &str) -> Result<PathBuf, String> {
        self.check_folder(folder).map_err(|error| match error {
            FolderError::Io(error) => location_error(Path::new(folder), &error),
            FolderError::Replaced(message) | FolderError::Rejected(message) => message,
        })
    }

    fn check_folder(&self, folder: &str) -> Result<PathBuf, FolderError> {
        let target = Path::new(folder);
        if !self.lock().map_err(FolderError::Rejected)?.iter().any(|granted| granted == target) {
            return Err(FolderError::Rejected(format!("この帳簿を選んだ記録がありません。: {folder}")));
        }
        let canonical = fs::canonicalize(target).map_err(FolderError::Io)?;
        if canonical != target || !fs::metadata(&canonical).map_err(FolderError::Io)?.is_dir() {
            return Err(FolderError::Replaced(format!("帳簿が選んだときと違います: {folder}")));
        }
        Ok(canonical)
    }

    pub fn resolve(&self, folder: &str, relative: &str) -> Result<PathBuf, String> {
        resolve_inside(&self.resolve_folder(folder)?, relative)
    }

    // 許した帳簿が元の場所に無い場合だけ false（別のものに置き換わったときも、選び直せるように含める）。
    // 許可やディスクの問題は再試行できるように理由を返す。
    pub fn is_available(&self, folder: &str) -> Result<bool, String> {
        let checked = self.check_folder(folder).and_then(|path| {
            fs::read_dir(path).map_err(FolderError::Io)
        });
        match checked {
            Ok(_) => Ok(true),
            Err(FolderError::Io(error)) if error.kind() == ErrorKind::NotFound => Ok(false),
            Err(FolderError::Replaced(_)) => Ok(false),
            Err(FolderError::Io(error)) => Err(location_error(Path::new(folder), &error)),
            Err(FolderError::Rejected(message)) => Err(message),
        }
    }

    fn lock(&self) -> Result<MutexGuard<'_, Vec<PathBuf>>, String> {
        self.folders.lock().map_err(|_| "読み書きできる帳簿の一覧を読めません".to_string())
    }

    fn save(&self, folders: &[PathBuf]) -> Result<(), String> {
        if let Some(dir) = self.list_file.parent() {
            fs::create_dir_all(dir).map_err(|error| format!("アプリの設定のフォルダを作れません: {error}"))?;
        }
        let text: String = folders.iter().map(|folder| format!("{}\n", folder.display())).collect();
        save_atomic_with(&self.list_file, &text, LIST_TMP_SUFFIX, |_| {})
    }
}

// 拡張子が keiricho（大文字・小文字は問わない）でなければ、名前の後ろに `.keiricho` を付ける。
pub fn with_keiricho_extension(path: &Path) -> PathBuf {
    with_extension_if_missing(path, YEAR_FOLDER_EXTENSION)
}

// ほかの拡張子に見える名前（`A.B`）にも、置き換えずに後ろへ付ける。
pub(crate) fn with_extension_if_missing(path: &Path, extension: &str) -> PathBuf {
    if has_extension(path, extension) {
        return path.to_path_buf();
    }
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".");
    name.push(extension);
    path.with_file_name(name)
}

fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension().is_some_and(|actual| actual.eq_ignore_ascii_case(extension))
}

// フォルダ（canonicalize した場所）が、年度のフォルダそのものか、その中にあるか。窓で選んだことのない年度のフォルダも含む。
pub(crate) fn is_inside_year_folder(canonical_folder: &Path) -> bool {
    canonical_folder.ancestors().any(|folder| has_extension(folder, YEAR_FOLDER_EXTENSION))
}

// 保存の窓で選んだ場所に、空の年度のフォルダを作って一覧に足す。
// 同じ名前のフォルダ・ファイルが既にあれば作らない（窓で「置き換える」を選んでも上書きしない）。
pub fn create_new_year_folder(folders: &YearFolders, path: &Path) -> Result<PathBuf, String> {
    let target = with_keiricho_extension(path);
    let name = target.file_name().unwrap_or_default().to_string_lossy().into_owned();
    if let Err(error) = fs::create_dir(&target) {
        if error.kind() == ErrorKind::AlreadyExists {
            return Err(format!("同じ名前の帳簿（{name}）が既にあるので、作りませんでした"));
        }
        return Err(format!("帳簿（{name}）を作れません: {error}"));
    }
    folders.grant(&target).inspect_err(|_| {
        let _ = fs::remove_dir(&target);
    })
}
