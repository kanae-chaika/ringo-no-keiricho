// 保存（保存形式.md 6章「保存」）: 同じフォルダの一時ファイルに書く → fsync → rename。
use std::cell::Cell;
use std::fs;

use ringo_no_keiricho_lib::storage::{save_atomic, save_atomic_with};

const DEVICE_ID: &str = "d_4h8s2k9w1m3p";

fn file_names(dir: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn save_writes_temp_then_renames() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("2026.json");
    fs::write(&target, "古い中身").unwrap();
    let is_checked = Cell::new(false);

    save_atomic_with(&target, "新しい中身", &format!("tmp-{DEVICE_ID}"), |temp| {
        // 差し替えの直前: 同じフォルダの一時ファイルに新しい中身があり、元のファイルはまだ古い中身
        assert_eq!(temp.parent(), target.parent());
        assert_eq!(temp.file_name().unwrap(), format!("2026.json.tmp-{DEVICE_ID}").as_str());
        assert_eq!(fs::read_to_string(temp).unwrap(), "新しい中身");
        assert_eq!(fs::read_to_string(&target).unwrap(), "古い中身");
        is_checked.set(true);
    })
    .unwrap();

    assert!(is_checked.get(), "差し替えの直前の確認が呼ばれていない");
}

#[test]
fn save_leaves_no_temp() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("2026.json");
    fs::write(&target, "古い中身").unwrap();

    save_atomic(&target, "新しい中身", DEVICE_ID).unwrap();

    assert_eq!(file_names(dir.path()), vec!["2026.json".to_string()]);
}

#[test]
fn save_replaces_content() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("2026.json");
    fs::write(&target, "古い中身").unwrap();

    save_atomic(&target, "新しい中身", DEVICE_ID).unwrap();

    assert_eq!(fs::read_to_string(&target).unwrap(), "新しい中身");
}

#[test]
fn save_creates_new_file() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("office.json");

    save_atomic(&target, "中身", DEVICE_ID).unwrap();

    assert_eq!(fs::read_to_string(&target).unwrap(), "中身");
    assert_eq!(file_names(dir.path()), vec!["office.json".to_string()]);
}

// 端末の ID は一時ファイルの名前に入るので、フォルダの外を指す ID は断る。
#[test]
fn save_rejects_device_id_pointing_outside() {
    let outer = tempfile::tempdir().unwrap();
    let dir = outer.path().join("book");
    fs::create_dir(&dir).unwrap();
    let target = dir.join("2026.json");
    fs::write(&target, "古い中身").unwrap();

    for device_id in ["../evil", "d_/../../evil", "d_a/b", ""] {
        assert!(save_atomic(&target, "新しい中身", device_id).is_err(), "{device_id:?} を断っていない");
    }

    assert_eq!(fs::read_to_string(&target).unwrap(), "古い中身");
    assert_eq!(file_names(&dir), vec!["2026.json".to_string()]);
    assert_eq!(file_names(outer.path()), vec!["book".to_string()]);
}

// 年度のフォルダは別のパソコンから渡されるので、一時ファイルの位置に、外を指すリンクが置かれていることがある。
#[cfg(unix)]
#[test]
fn save_does_not_write_through_symlink_at_temp_path() {
    let outer = tempfile::tempdir().unwrap();
    let dir = outer.path().join("book");
    fs::create_dir(&dir).unwrap();
    let secret = outer.path().join("secret.json");
    fs::write(&secret, "外のファイル").unwrap();
    let target = dir.join("2026.json");
    fs::write(&target, "古い中身").unwrap();
    std::os::unix::fs::symlink(&secret, dir.join(format!("2026.json.tmp-{DEVICE_ID}"))).unwrap();

    save_atomic(&target, "新しい中身", DEVICE_ID).unwrap();

    assert_eq!(fs::read_to_string(&secret).unwrap(), "外のファイル");
    assert_eq!(fs::read_to_string(&target).unwrap(), "新しい中身");
    assert_eq!(file_names(&dir), vec!["2026.json".to_string()]);
}

// 前の保存が途中で止まると、一時ファイルが残る。残っていても、次の保存は通る。
#[test]
fn save_succeeds_when_temp_file_is_left_over() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("2026.json");
    fs::write(&target, "古い中身").unwrap();
    fs::write(dir.path().join(format!("2026.json.tmp-{DEVICE_ID}")), "書きかけ").unwrap();

    save_atomic(&target, "新しい中身", DEVICE_ID).unwrap();

    assert_eq!(fs::read_to_string(&target).unwrap(), "新しい中身");
    assert_eq!(file_names(dir.path()), vec!["2026.json".to_string()]);
}
