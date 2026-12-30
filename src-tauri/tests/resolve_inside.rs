// 読み書きできるのは、年度のフォルダの中だけ。渡された相対パスがその外を指すときは断る。
use std::fs;
use std::path::Path;

use ringo_no_keiricho_lib::paths::resolve_inside;

// 年度のフォルダ（root）と、その外のフォルダ（outside）を作る。
struct Fixture {
    _base: tempfile::TempDir,
    root: std::path::PathBuf,
    outside: std::path::PathBuf,
}

fn fixture() -> Fixture {
    let base = tempfile::tempdir().unwrap();
    let root = base.path().join("2026_架空.keiricho");
    let outside = base.path().join("outside");
    fs::create_dir(&root).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.json"), "外の中身").unwrap();
    Fixture { _base: base, root, outside }
}

fn canonical(path: &Path) -> std::path::PathBuf {
    fs::canonicalize(path).unwrap()
}

#[test]
fn accepts_existing_file_inside() {
    let f = fixture();
    fs::create_dir_all(f.root.join("backups/2026")).unwrap();
    fs::write(f.root.join("2026.json"), "中身").unwrap();
    fs::write(f.root.join("backups/2026/old.json"), "前の中身").unwrap();

    assert_eq!(resolve_inside(&f.root, "2026.json").unwrap(), canonical(&f.root.join("2026.json")));
    assert_eq!(
        resolve_inside(&f.root, "backups/2026/old.json").unwrap(),
        canonical(&f.root.join("backups/2026/old.json"))
    );
}

// 名前に「..」の文字を含んでも、1つの名前なら中を指す。
#[test]
fn accepts_name_containing_two_dots() {
    let f = fixture();
    fs::create_dir(f.root.join("a..b")).unwrap();
    fs::write(f.root.join("a..b/office.json"), "中身").unwrap();

    let resolved = resolve_inside(&f.root, "a..b/office.json").unwrap();

    assert_eq!(fs::read_to_string(resolved).unwrap(), "中身");
}

// 保存では、まだないファイルを指す。
#[test]
fn accepts_new_path_inside() {
    let f = fixture();
    fs::create_dir(f.root.join("backups")).unwrap();

    let resolved = resolve_inside(&f.root, "backups/2026/new.json").unwrap();

    assert!(resolved.starts_with(canonical(&f.root)));
    assert!(resolved.ends_with("backups/2026/new.json"));
    assert_eq!(resolve_inside(&f.root, "2026.json").unwrap(), canonical(&f.root).join("2026.json"));
}

#[test]
fn rejects_parent_dir() {
    let f = fixture();
    fs::create_dir(f.root.join("a")).unwrap();

    for path in ["../outside/secret.json", "a/../../outside/secret.json", "a/../office.json", ".."] {
        assert!(resolve_inside(&f.root, path).is_err(), "{path:?} を断っていない");
    }
}

#[test]
fn rejects_absolute_path() {
    let f = fixture();
    let absolute = f.outside.join("secret.json");

    assert!(resolve_inside(&f.root, absolute.to_str().unwrap()).is_err());
    // 年度のフォルダの中を指していても、絶対パスは受け付けない（相対パスだけを受け付ける）。
    let inside = f.root.join("office.json");
    assert!(resolve_inside(&f.root, inside.to_str().unwrap()).is_err());
}

#[test]
fn rejects_empty_path() {
    let f = fixture();

    assert!(resolve_inside(&f.root, "").is_err());
}

#[cfg(unix)]
#[test]
fn rejects_symlink_pointing_outside() {
    let f = fixture();
    std::os::unix::fs::symlink(&f.outside, f.root.join("link")).unwrap();
    std::os::unix::fs::symlink(f.outside.join("secret.json"), f.root.join("secret-link.json")).unwrap();

    // 既にあるファイル（読む）
    assert!(resolve_inside(&f.root, "link/secret.json").is_err());
    assert!(resolve_inside(&f.root, "secret-link.json").is_err());
    // まだないファイル（保存）。いちばん深い既存の祖先がリンクで外へ出る。
    assert!(resolve_inside(&f.root, "link/new.json").is_err());
    assert!(resolve_inside(&f.root, "link/new/2026.json").is_err());
}

#[cfg(unix)]
#[test]
fn accepts_symlink_staying_inside() {
    let f = fixture();
    fs::create_dir(f.root.join("backups")).unwrap();
    fs::write(f.root.join("backups/office.json"), "中身").unwrap();
    std::os::unix::fs::symlink(f.root.join("backups"), f.root.join("別名")).unwrap();

    let resolved = resolve_inside(&f.root, "別名/office.json").unwrap();

    assert_eq!(resolved, canonical(&f.root.join("backups/office.json")));
}
