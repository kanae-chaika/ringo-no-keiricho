// 年度のフォルダの中への保存。中のフォルダ（backups/<名前>/）が無ければ作ってから書く。外を指すパスは断り、何も作らない。
use std::fs;
use std::path::PathBuf;

use ringo_no_keiricho_lib::paths::YearFolders;
use ringo_no_keiricho_lib::storage::save_text;

const DEVICE_ID: &str = "d_aaaaaaaaaaaa";

// 許した年度のフォルダ（book。場所の文字列は folder）と、その外のフォルダ（outside）を作る。
struct Fixture {
    base: tempfile::TempDir,
    book: PathBuf,
    folders: YearFolders,
    folder: String,
}

fn fixture() -> Fixture {
    let base = tempfile::tempdir().unwrap();
    let book = base.path().join("2026_架空.keiricho");
    let config = base.path().join("config");
    fs::create_dir(&book).unwrap();
    fs::create_dir(&config).unwrap();
    let folders = YearFolders::load(&config.join("year-folders.txt")).unwrap();
    let folder = folders.grant(&book).unwrap().to_str().unwrap().to_string();
    Fixture { base, book, folders, folder }
}

#[test]
fn saves_file_directly_inside() {
    let f = fixture();

    save_text(&f.folders, &f.folder, "office.json", "中身", DEVICE_ID).unwrap();

    assert_eq!(fs::read_to_string(f.book.join("office.json")).unwrap(), "中身");
}

#[test]
fn creates_missing_folders_inside_and_saves() {
    let f = fixture();

    save_text(&f.folders, &f.folder, "backups/2026/2026-12-08T140200-auto.json", "直す前", DEVICE_ID).unwrap();
    save_text(&f.folders, &f.folder, "backups/office/2026-12-08T140200-auto.json", "事業所", DEVICE_ID).unwrap();

    assert_eq!(fs::read_to_string(f.book.join("backups/2026/2026-12-08T140200-auto.json")).unwrap(), "直す前");
    assert_eq!(fs::read_to_string(f.book.join("backups/office/2026-12-08T140200-auto.json")).unwrap(), "事業所");
    // 一時ファイルは残らない
    let names: Vec<String> = fs::read_dir(f.book.join("backups/2026")).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(names, vec!["2026-12-08T140200-auto.json".to_string()]);
}

#[test]
fn rejects_paths_outside_without_creating_folders() {
    let f = fixture();

    for relative in ["backups/../../x.json", "backups/../x.json", "../x.json", "/x.json"] {
        assert!(save_text(&f.folders, &f.folder, relative, "外", DEVICE_ID).is_err(), "{relative} を断らなかった");
    }

    assert!(!f.base.path().join("x.json").exists());
    assert!(!f.book.join("backups").exists());
}

#[test]
fn rejects_wrong_device_id_without_creating_folders() {
    let f = fixture();

    assert!(save_text(&f.folders, &f.folder, "backups/2026/a.json", "中身", "d_../x").is_err());

    assert!(!f.book.join("backups").exists());
}

// 年度のフォルダの中のシンボリックリンクが年度のフォルダそのものを指すときは断り、親のフォルダに一時ファイルを書かない。
#[cfg(unix)]
#[test]
fn rejects_link_to_year_folder_without_writing_outside() {
    let f = fixture();
    std::os::unix::fs::symlink(&f.book, f.book.join("self")).unwrap();
    // 年度のフォルダを保存先とみなしたときの一時ファイルの名前（`<年度のフォルダの名前>.tmp-<端末の ID>`）
    let temp_outside = f.base.path().join(format!("2026_架空.keiricho.tmp-{DEVICE_ID}"));
    fs::write(&temp_outside, "外のファイル").unwrap();
    let list = |path: &std::path::Path| {
        let mut names: Vec<String> = fs::read_dir(path).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    };
    let before = list(f.base.path());

    assert!(save_text(&f.folders, &f.folder, "self", "中身", DEVICE_ID).is_err());

    assert_eq!(fs::read_to_string(&temp_outside).unwrap(), "外のファイル");
    assert_eq!(list(f.base.path()), before);
}
