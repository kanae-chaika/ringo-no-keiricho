// 作りかけの帳簿の片づけ（ファイルと、空になった年度のフォルダを消す）。消せるのは、許した年度のフォルダの中だけで、中身のある年度のフォルダは消さない。
use std::fs;
use std::path::PathBuf;

use ringo_no_keiricho_lib::paths::YearFolders;
use ringo_no_keiricho_lib::storage::{remove_empty_year_folder, remove_file};

// 許した年度のフォルダ（book。場所の文字列は folder）と、その外のフォルダ（outside）を作る。
struct Fixture {
    _base: tempfile::TempDir,
    book: PathBuf,
    outside: PathBuf,
    list_file: PathBuf,
    folders: YearFolders,
    folder: String,
}

fn fixture() -> Fixture {
    let base = tempfile::tempdir().unwrap();
    let book = base.path().join("2026_架空.keiricho");
    let outside = base.path().join("outside");
    let config = base.path().join("config");
    fs::create_dir(&book).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::create_dir(&config).unwrap();
    fs::write(outside.join("secret.json"), "外の中身").unwrap();
    let list_file = config.join("year-folders.txt");
    let folders = YearFolders::load(&list_file).unwrap();
    let folder = folders.grant(&book).unwrap().to_str().unwrap().to_string();
    Fixture { _base: base, book, outside, list_file, folders, folder }
}

#[test]
fn removes_file_inside() {
    let f = fixture();
    fs::write(f.book.join("office.json"), "中身").unwrap();

    remove_file(&f.folders, &f.folder, "office.json").unwrap();

    assert!(!f.book.join("office.json").exists());
    assert!(f.book.is_dir());
}

// 空になった年度のフォルダを消す。消したあとは、読み書きできる場所からも外れ、次の起動でも外れたまま。
#[test]
fn removes_empty_year_folder_and_forgets_it() {
    let f = fixture();

    remove_empty_year_folder(&f.folders, &f.folder).unwrap();

    assert!(!f.book.exists());
    assert!(f.folders.is_available(&f.folder).is_err());
    // 同じ場所に別のフォルダができても、選び直すまでは読み書きできない
    fs::create_dir(&f.book).unwrap();
    assert!(f.folders.resolve_folder(&f.folder).is_err());
    assert!(YearFolders::load(&f.list_file).unwrap().resolve_folder(&f.folder).is_err());
}

#[test]
fn keeps_year_folder_with_contents() {
    let f = fixture();
    fs::write(f.book.join("office.json"), "中身").unwrap();

    assert!(remove_empty_year_folder(&f.folders, &f.folder).is_err());

    assert_eq!(fs::read_to_string(f.book.join("office.json")).unwrap(), "中身");
    // 消せなかった年度のフォルダは、読み書きできるまま
    assert!(f.folders.resolve(&f.folder, "office.json").is_ok());
}

#[test]
fn rejects_parent_dir() {
    let f = fixture();

    assert!(remove_file(&f.folders, &f.folder, "../outside/secret.json").is_err());

    assert_eq!(fs::read_to_string(f.outside.join("secret.json")).unwrap(), "外の中身");
}

#[test]
fn rejects_absolute_path() {
    let f = fixture();
    let secret = f.outside.join("secret.json");

    assert!(remove_file(&f.folders, &f.folder, secret.to_str().unwrap()).is_err());

    assert_eq!(fs::read_to_string(secret).unwrap(), "外の中身");
}

// 空のパスは年度のフォルダそのもの。ファイルとしては消さない。
#[test]
fn rejects_empty_path() {
    let f = fixture();

    assert!(remove_file(&f.folders, &f.folder, "").is_err());

    assert!(f.book.is_dir());
}

#[cfg(unix)]
#[test]
fn rejects_symlink_pointing_outside() {
    let f = fixture();
    std::os::unix::fs::symlink(&f.outside, f.book.join("link")).unwrap();
    std::os::unix::fs::symlink(f.outside.join("secret.json"), f.book.join("secret-link.json")).unwrap();

    assert!(remove_file(&f.folders, &f.folder, "link/secret.json").is_err());
    assert!(remove_file(&f.folders, &f.folder, "secret-link.json").is_err());

    assert_eq!(fs::read_to_string(f.outside.join("secret.json")).unwrap(), "外の中身");
}

// 許していないフォルダは、空でも消さない。中のファイルも消さない。
#[test]
fn rejects_folder_that_was_not_granted() {
    let f = fixture();
    let empty = f.outside.join("empty");
    fs::create_dir(&empty).unwrap();
    let outside = fs::canonicalize(&f.outside).unwrap();
    let empty_canonical = fs::canonicalize(&empty).unwrap();

    assert!(remove_file(&f.folders, outside.to_str().unwrap(), "secret.json").is_err());
    assert!(remove_empty_year_folder(&f.folders, empty_canonical.to_str().unwrap()).is_err());
    assert!(remove_empty_year_folder(&f.folders, empty.to_str().unwrap()).is_err());

    assert_eq!(fs::read_to_string(f.outside.join("secret.json")).unwrap(), "外の中身");
    assert!(empty.is_dir());
}
