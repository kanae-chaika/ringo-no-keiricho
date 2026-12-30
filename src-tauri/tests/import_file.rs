// 開く窓で選んだ、取り込むファイルの読み取り。窓は出さず、選ばれた場所を渡して確かめる。
// 中身は変えずに読み、上限を超えるファイルは読まず、読んだあとも元のファイルは同じまま。
use std::fs;
use std::path::Path;

use ringo_no_keiricho_lib::import_file::{ImportFileRead, MAX_IMPORT_BYTES, encode_import_file, read_import_file, read_with_limit};

// フォルダの直下の名前の一覧（並べ替え済み）
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

#[test]
fn reads_bytes_unchanged_and_returns_only_the_file_name() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("架空の帳簿.tien");
    // 文字として読めないバイト（Shift_JIS・バイナリ）も、そのまま返す
    let content: Vec<u8> = vec![0x04, 0x0b, 0x82, 0xa0, 0x00, 0xff, 0x0d, 0x0a];
    fs::write(&path, &content).unwrap();

    let read = read_import_file(&path).unwrap();

    assert_eq!(read, ImportFileRead::Picked { name: "架空の帳簿.tien".to_string(), bytes: content.clone() });
    // 読んだあとも、元のファイルは同じで、ほかのファイルを作らない
    assert_eq!(fs::read(&path).unwrap(), content);
    assert_eq!(names(dir.path()), ["架空の帳簿.tien"]);
}

#[test]
fn reads_an_empty_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("empty.txt");
    fs::write(&path, b"").unwrap();

    assert_eq!(read_import_file(&path).unwrap(), ImportFileRead::Picked { name: "empty.txt".to_string(), bytes: vec![] });
}

#[test]
fn the_limit_is_64_mebibytes() {
    assert_eq!(MAX_IMPORT_BYTES, 64 * 1024 * 1024);
}

#[test]
fn reads_a_file_of_exactly_the_limit() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.txt");
    fs::write(&path, b"12345678").unwrap();

    assert_eq!(read_with_limit(&path, 8).unwrap(), ImportFileRead::Picked { name: "a.txt".to_string(), bytes: b"12345678".to_vec() });
}

#[test]
fn refuses_a_file_over_the_limit_without_changing_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.txt");
    fs::write(&path, b"123456789").unwrap();

    assert_eq!(read_with_limit(&path, 8).unwrap(), ImportFileRead::TooLarge);
    assert_eq!(fs::read(&path).unwrap(), b"123456789");
}

#[test]
fn fails_for_a_missing_file() {
    let dir = tempfile::tempdir().unwrap();

    assert!(read_import_file(&dir.path().join("none.tien")).is_err());
}

#[test]
fn fails_for_a_folder() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("folder.tien");
    fs::create_dir(&folder).unwrap();

    assert!(read_import_file(&folder).is_err());
}

#[test]
fn encodes_canceled_and_too_large_as_one_byte() {
    assert_eq!(encode_import_file(None).unwrap(), [0]);
    assert_eq!(encode_import_file(Some(ImportFileRead::TooLarge)).unwrap(), [1]);
}

#[test]
fn encodes_the_name_length_the_name_and_the_bytes() {
    let read = ImportFileRead::Picked { name: "帳簿.txt".to_string(), bytes: vec![0x00, 0xff, 0x41] };

    let encoded = encode_import_file(Some(read)).unwrap();

    let name = "帳簿.txt".as_bytes();
    let mut expected = vec![2];
    expected.extend_from_slice(&(name.len() as u32).to_le_bytes());
    expected.extend_from_slice(name);
    expected.extend_from_slice(&[0x00, 0xff, 0x41]);
    assert_eq!(encoded, expected);
}
