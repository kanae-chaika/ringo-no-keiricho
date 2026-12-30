// 年度のフォルダの一覧。直下と、中のフォルダ（backups/ など）の直下を返す。一覧できるのは、許した年度のフォルダの中だけ。
use std::fs;
use std::path::PathBuf;

use ringo_no_keiricho_lib::paths::YearFolders;
use ringo_no_keiricho_lib::storage::list_dir;

// 許した年度のフォルダ（book。場所の文字列は folder）と、その外のフォルダ（outside）を作る。
struct Fixture {
    _base: tempfile::TempDir,
    book: PathBuf,
    outside: PathBuf,
    folders: YearFolders,
    folder: String,
}

fn fixture() -> Fixture {
    let base = tempfile::tempdir().unwrap();
    let book = base.path().join("2025_架空.keiricho");
    let outside = base.path().join("outside");
    let config = base.path().join("config");
    fs::create_dir(&book).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::create_dir(&config).unwrap();
    fs::write(outside.join("secret.json"), "外の中身").unwrap();
    let folders = YearFolders::load(&config.join("year-folders.txt")).unwrap();
    let folder = folders.grant(&book).unwrap().to_str().unwrap().to_string();
    Fixture { _base: base, book, outside, folders, folder }
}

fn entry(name: &str, is_directory: bool) -> (String, bool) {
    (name.to_string(), is_directory)
}

#[test]
fn lists_top_level_without_relative_path() {
    let f = fixture();
    fs::write(f.book.join("office.json"), "中身").unwrap();
    fs::write(f.book.join("2025.json"), "中身").unwrap();
    fs::create_dir_all(f.book.join("backups/2025")).unwrap();

    let entries = list_dir(&f.folders, &f.folder, None).unwrap();

    assert_eq!(entries, vec![entry("2025.json", false), entry("backups", true), entry("office.json", false)]);
}

#[test]
fn lists_inside_inner_folder() {
    let f = fixture();
    fs::create_dir_all(f.book.join("backups/2025")).unwrap();
    fs::create_dir_all(f.book.join("backups/2025-r2")).unwrap();
    fs::create_dir_all(f.book.join("backups/office")).unwrap();
    fs::write(f.book.join("backups/2025/2025-12-08T140200-auto.json"), "写し").unwrap();

    let entries = list_dir(&f.folders, &f.folder, Some("backups")).unwrap();

    assert_eq!(entries, vec![entry("2025", true), entry("2025-r2", true), entry("office", true)]);
    assert_eq!(
        list_dir(&f.folders, &f.folder, Some("backups/2025")).unwrap(),
        vec![entry("2025-12-08T140200-auto.json", false)]
    );
}

#[test]
fn missing_inner_folder_is_empty() {
    let f = fixture();
    fs::write(f.book.join("office.json"), "中身").unwrap();

    assert_eq!(list_dir(&f.folders, &f.folder, Some("backups")).unwrap(), Vec::<(String, bool)>::new());
    // 一覧しただけでは、フォルダを作らない
    assert!(!f.book.join("backups").exists());
}

#[test]
fn rejects_path_outside_year_folder() {
    let f = fixture();
    fs::create_dir_all(f.book.join("backups")).unwrap();

    for relative in ["..", "../outside", "backups/..", "backups/../../outside"] {
        assert!(list_dir(&f.folders, &f.folder, Some(relative)).is_err(), "{relative} を断らなかった");
    }
    let absolute = f.outside.to_str().unwrap().to_string();
    assert!(list_dir(&f.folders, &f.folder, Some(&absolute)).is_err());
}

#[test]
fn rejects_folder_not_granted() {
    let f = fixture();
    let outside = f.outside.to_str().unwrap().to_string();

    assert!(list_dir(&f.folders, &outside, None).is_err());
    assert!(list_dir(&f.folders, &outside, Some("backups")).is_err());
}
