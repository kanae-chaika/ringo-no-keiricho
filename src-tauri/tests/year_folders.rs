// 読み書きできる年度のフォルダの一覧。使う人が窓で選んだ（または OS から開く要求が来た）年度のフォルダの中だけを読み書きできる。
// 画面から渡されたパスでは、範囲を広げられない。一覧はファイルに残り、次の起動でも同じ範囲になる。
use std::fs;
use std::path::{Path, PathBuf};

use ringo_no_keiricho_lib::paths::{YearFolders, create_new_year_folder, with_keiricho_extension};

// 年度のフォルダを置く場所（books）、その外のフォルダ（outside）、一覧を残すファイル（list_file）を作る。
struct Fixture {
    _base: tempfile::TempDir,
    books: PathBuf,
    outside: PathBuf,
    list_file: PathBuf,
    folders: YearFolders,
}

fn fixture() -> Fixture {
    let base = tempfile::tempdir().unwrap();
    let books = base.path().join("books");
    let outside = base.path().join("outside");
    let config = base.path().join("config");
    fs::create_dir(&books).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::create_dir(&config).unwrap();
    fs::write(outside.join("secret.json"), "外の中身").unwrap();
    let list_file = config.join("year-folders.txt");
    let folders = YearFolders::load(&list_file).unwrap();
    Fixture { _base: base, books, outside, list_file, folders }
}

// 中に office.json がある年度のフォルダを作る（まだ許していない）。
fn make_year_folder(parent: &Path, name: &str) -> PathBuf {
    let folder = parent.join(name);
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("office.json"), "中身").unwrap();
    folder
}

// 窓で選んだときと同じく、年度のフォルダを許す。画面へ返す場所（文字列）を返す。
fn grant(folders: &YearFolders, folder: &Path) -> String {
    folders.grant(folder).unwrap().to_str().unwrap().to_string()
}

fn canonical(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap()
}

#[test]
fn resolves_inside_granted_folder() {
    let f = fixture();
    let folder = grant(&f.folders, &make_year_folder(&f.books, "2026_架空.keiricho"));

    let resolved = f.folders.resolve(&folder, "office.json").unwrap();

    assert_eq!(fs::read_to_string(&resolved).unwrap(), "中身");
    assert_eq!(resolved, canonical(&f.books.join("2026_架空.keiricho/office.json")));
    assert_eq!(f.folders.resolve_folder(&folder).unwrap(), canonical(&f.books.join("2026_架空.keiricho")));
    assert!(f.folders.is_available(&folder).unwrap());
    // まだないファイル（保存）も、中なら指せる
    assert!(f.folders.resolve(&folder, "2026.json").unwrap().starts_with(canonical(&f.books.join("2026_架空.keiricho"))));
}

#[test]
fn rejects_before_anything_is_granted() {
    let f = fixture();
    let folder = make_year_folder(&f.books, "2026_架空.keiricho");
    let folder = folder.to_str().unwrap();

    assert!(f.folders.resolve(folder, "office.json").is_err());
    assert!(f.folders.resolve_folder(folder).is_err());
    assert_eq!(
        f.folders.is_available(folder),
        Err(format!("この帳簿を選んだ記録がありません。: {folder}"))
    );
}

// 画面から渡された場所が、実際にある年度のフォルダでも、窓で選んでいなければ断る。
#[test]
fn rejects_folder_that_was_not_granted() {
    let f = fixture();
    let granted = grant(&f.folders, &make_year_folder(&f.books, "2026_架空.keiricho"));
    let other = make_year_folder(&f.books, "2027_架空.keiricho");
    let other_canonical = canonical(&other);

    for folder in [other.to_str().unwrap(), other_canonical.to_str().unwrap(), f.outside.to_str().unwrap()] {
        assert!(f.folders.resolve(folder, "office.json").is_err(), "{folder:?} を断っていない");
        assert!(f.folders.resolve_folder(folder).is_err(), "{folder:?} を断っていない");
        assert!(f.folders.is_available(folder).is_err(), "{folder:?} を使えるとしている");
    }
    // 許した年度のフォルダは、そのまま使える
    assert!(f.folders.resolve(&granted, "office.json").is_ok());
}

// 許した年度のフォルダの、親のフォルダ・中のフォルダ・空の文字を、年度のフォルダとして渡しても断る。
#[test]
fn rejects_parent_or_child_of_granted_folder_as_folder() {
    let f = fixture();
    let granted_path = make_year_folder(&f.books, "2026_架空.keiricho");
    fs::create_dir(granted_path.join("backups")).unwrap();
    fs::write(f.books.join("office.json"), "親の中身").unwrap();
    let granted = grant(&f.folders, &granted_path);
    let parent = canonical(&f.books);
    let child = canonical(&granted_path.join("backups"));

    for folder in [parent.to_str().unwrap(), child.to_str().unwrap(), "", "/"] {
        assert!(f.folders.resolve(folder, "office.json").is_err(), "{folder:?} を断っていない");
        assert!(f.folders.resolve_folder(folder).is_err(), "{folder:?} を断っていない");
    }
    assert!(f.folders.resolve(&granted, "office.json").is_ok());
}

#[test]
fn rejects_relative_path_pointing_outside_granted_folder() {
    let f = fixture();
    let granted = grant(&f.folders, &make_year_folder(&f.books, "2026_架空.keiricho"));
    make_year_folder(&f.books, "2027_架空.keiricho");
    let absolute_outside = f.outside.join("secret.json");
    let absolute_inside = canonical(&f.books.join("2026_架空.keiricho/office.json"));

    for path in [
        "../2027_架空.keiricho/office.json",
        "../../outside/secret.json",
        "..",
        ".",
        "",
        absolute_outside.to_str().unwrap(),
        // 中を指していても、絶対パスは受け付けない（相対パスだけを受け付ける）
        absolute_inside.to_str().unwrap(),
    ] {
        assert!(f.folders.resolve(&granted, path).is_err(), "{path:?} を断っていない");
    }
}

#[cfg(unix)]
#[test]
fn rejects_symlink_pointing_outside_granted_folder() {
    let f = fixture();
    let granted_path = make_year_folder(&f.books, "2026_架空.keiricho");
    std::os::unix::fs::symlink(&f.outside, granted_path.join("link")).unwrap();
    std::os::unix::fs::symlink(f.outside.join("secret.json"), granted_path.join("secret-link.json")).unwrap();
    let granted = grant(&f.folders, &granted_path);

    assert!(f.folders.resolve(&granted, "link/secret.json").is_err());
    assert!(f.folders.resolve(&granted, "secret-link.json").is_err());
    assert!(f.folders.resolve(&granted, "link/new.json").is_err());
}

// 許したあとで、年度のフォルダが別の場所を指すシンボリックリンクに置き換わったら、断る。
#[cfg(unix)]
#[test]
fn rejects_granted_folder_replaced_by_symlink_to_outside() {
    let f = fixture();
    let granted_path = make_year_folder(&f.books, "2026_架空.keiricho");
    let granted = grant(&f.folders, &granted_path);
    fs::rename(&granted_path, f.books.join("moved.keiricho")).unwrap();
    std::os::unix::fs::symlink(&f.outside, &granted_path).unwrap();

    assert!(f.folders.resolve(&granted, "secret.json").is_err());
    assert!(f.folders.resolve_folder(&granted).is_err());
    assert!(!f.folders.is_available(&granted).unwrap());
    assert_eq!(fs::read_to_string(f.outside.join("secret.json")).unwrap(), "外の中身");
}

#[test]
fn grant_accepts_only_existing_folder() {
    let f = fixture();
    let file = f.books.join("file.keiricho");
    fs::write(&file, "中身").unwrap();
    let missing = f.books.join("none.keiricho");

    assert!(f.folders.grant(&missing).is_err());
    assert!(f.folders.grant(&file).is_err());

    // 断ったあとも、どちらも読み書きできない
    assert!(f.folders.resolve_folder(missing.to_str().unwrap()).is_err());
    assert!(f.folders.resolve_folder(file.to_str().unwrap()).is_err());
    assert!(f.folders.resolve_folder(canonical(&file).to_str().unwrap()).is_err());
}

// 一覧のファイルは1行に1つの場所。改行を含む場所は、一覧の行を増やせるので断る。
#[cfg(unix)]
#[test]
fn grant_rejects_path_containing_newline() {
    let f = fixture();
    let other = make_year_folder(&f.books, "2027_架空.keiricho");
    let tricky = f.books.join(format!("a\n{}", canonical(&other).display()));
    fs::create_dir_all(&tricky).unwrap();

    assert!(f.folders.grant(&tricky).is_err());

    let reloaded = YearFolders::load(&f.list_file).unwrap();
    assert!(reloaded.resolve_folder(canonical(&other).to_str().unwrap()).is_err());
}

#[test]
fn granted_folders_survive_reload_from_list_file() {
    let f = fixture();
    let first = grant(&f.folders, &make_year_folder(&f.books, "2026_架空.keiricho"));
    let second = grant(&f.folders, &make_year_folder(&f.books, "2027_架空.keiricho"));
    let never = make_year_folder(&f.books, "2028_架空.keiricho");

    let reloaded = YearFolders::load(&f.list_file).unwrap();

    assert_eq!(fs::read_to_string(reloaded.resolve(&first, "office.json").unwrap()).unwrap(), "中身");
    assert!(reloaded.resolve(&second, "office.json").is_ok());
    assert!(reloaded.resolve_folder(canonical(&never).to_str().unwrap()).is_err());
}

// 一覧のファイルがまだない（初めて起動した）ときは、何も許していない。
#[test]
fn load_without_list_file_grants_nothing() {
    let f = fixture();
    let folder = make_year_folder(&f.books, "2026_架空.keiricho");

    assert!(!f.list_file.exists());
    assert!(f.folders.resolve_folder(canonical(&folder).to_str().unwrap()).is_err());
}

#[test]
fn forget_removes_only_that_folder_and_survives_reload() {
    let f = fixture();
    let first = grant(&f.folders, &make_year_folder(&f.books, "2026_架空.keiricho"));
    let second = grant(&f.folders, &make_year_folder(&f.books, "2027_架空.keiricho"));

    f.folders.forget(&first).unwrap();

    assert!(f.folders.resolve(&first, "office.json").is_err());
    assert!(f.folders.is_available(&first).is_err());
    assert!(f.folders.resolve(&second, "office.json").is_ok());
    let reloaded = YearFolders::load(&f.list_file).unwrap();
    assert!(reloaded.resolve(&first, "office.json").is_err());
    assert!(reloaded.resolve(&second, "office.json").is_ok());
    // 外しても、年度のフォルダの中身は消さない
    assert_eq!(fs::read_to_string(f.books.join("2026_架空.keiricho/office.json")).unwrap(), "中身");
}

// 許した年度のフォルダが、あとで無くなった（消した・動かした・ディスクを外した）ときは、使えないと答える。
#[test]
fn granted_folder_that_disappeared_is_not_available() {
    let f = fixture();
    let granted_path = make_year_folder(&f.books, "2026_架空.keiricho");
    let granted = grant(&f.folders, &granted_path);

    fs::remove_dir_all(&granted_path).unwrap();

    assert!(!f.folders.is_available(&granted).unwrap());
    assert!(f.folders.resolve(&granted, "office.json").is_err());
}

#[test]
fn granted_folder_replaced_by_file_is_not_available() {
    let f = fixture();
    let granted_path = make_year_folder(&f.books, "2026_架空.keiricho");
    let granted = grant(&f.folders, &granted_path);
    fs::remove_dir_all(&granted_path).unwrap();
    fs::write(&granted_path, "中身").unwrap();

    assert!(!f.folders.is_available(&granted).unwrap());
    assert!(f.folders.resolve_folder(&granted).unwrap_err().starts_with("帳簿が選んだときと違います"));
}

// 名前の大文字と小文字だけを変えたとき。大文字と小文字を区別しないディスク（Mac の標準）では、元の名前でも見つかる。
#[test]
fn granted_folder_renamed_only_in_case_is_not_available_until_granted_again() {
    let f = fixture();
    let granted_path = make_year_folder(&f.books, "2026_Kakuu.keiricho");
    let granted = grant(&f.folders, &granted_path);
    let renamed = f.books.join("2026_kakuu.keiricho");
    fs::rename(&granted_path, &renamed).unwrap();

    assert!(!f.folders.is_available(&granted).unwrap());
    assert!(f.folders.resolve(&granted, "office.json").is_err());

    let regranted = grant(&f.folders, &renamed);
    assert!(f.folders.is_available(&regranted).unwrap());
    assert!(f.folders.resolve(&regranted, "office.json").is_ok());
}

#[test]
fn with_keiricho_extension_adds_only_when_missing() {
    for (given, expected) in [
        ("2026_架空", "2026_架空.keiricho"),
        ("2026_架空.keiricho", "2026_架空.keiricho"),
        ("2026_架空.KEIRICHO", "2026_架空.KEIRICHO"),
        ("2026_架空.Keiricho", "2026_架空.Keiricho"),
        // ほかの拡張子に見える名前（名前に「.」を含む事業所）は、そのあとに付ける
        ("2026_架空.json", "2026_架空.json.keiricho"),
        ("2026_A.B", "2026_A.B.keiricho"),
        ("keiricho", "keiricho.keiricho"),
    ] {
        let result = with_keiricho_extension(&Path::new("/books").join(given));
        assert_eq!(result, Path::new("/books").join(expected), "{given:?}");
    }
}

#[test]
fn creates_new_year_folder_with_extension_and_grants_it() {
    let f = fixture();

    let created = create_new_year_folder(&f.folders, &f.books.join("2026_架空")).unwrap();

    assert_eq!(canonical(&created), canonical(&f.books.join("2026_架空.keiricho")));
    assert!(f.books.join("2026_架空.keiricho").is_dir());
    assert_eq!(fs::read_dir(f.books.join("2026_架空.keiricho")).unwrap().count(), 0);
    // 返した場所で、そのまま中を読み書きできる
    let folder = created.to_str().unwrap();
    assert!(f.folders.is_available(folder).unwrap());
    assert!(f.folders.resolve(folder, "office.json").unwrap().starts_with(canonical(&f.books.join("2026_架空.keiricho"))));
    // 次の起動でも読み書きできる
    assert!(YearFolders::load(&f.list_file).unwrap().resolve(folder, "office.json").is_ok());
}

#[test]
fn creates_new_year_folder_without_doubling_extension() {
    let f = fixture();

    create_new_year_folder(&f.folders, &f.books.join("帳簿.keiricho")).unwrap();
    create_new_year_folder(&f.folders, &f.books.join("別の帳簿.KEIRICHO")).unwrap();

    let mut names: Vec<String> = fs::read_dir(&f.books)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(names, ["別の帳簿.KEIRICHO", "帳簿.keiricho"]);
}

// 保存の窓で「置き換える」を選んでも、既にある年度のフォルダは上書きしない。作らなかった年度のフォルダを、読み書きできる場所にも足さない。
#[test]
fn does_not_create_or_grant_when_folder_already_exists() {
    let f = fixture();
    let existing = make_year_folder(&f.books, "2026_架空.keiricho");
    fs::write(existing.join("2026.json"), "伝票のある年度のファイル").unwrap();

    for name in ["2026_架空", "2026_架空.keiricho"] {
        let error = create_new_year_folder(&f.folders, &f.books.join(name)).unwrap_err();
        assert_eq!(error, "同じ名前の帳簿（2026_架空.keiricho）が既にあるので、作りませんでした");
    }

    assert_eq!(fs::read_to_string(existing.join("office.json")).unwrap(), "中身");
    assert_eq!(fs::read_to_string(existing.join("2026.json")).unwrap(), "伝票のある年度のファイル");
    assert_eq!(fs::read_dir(&existing).unwrap().count(), 2);
    let existing_canonical = canonical(&existing);
    assert!(f.folders.resolve_folder(existing_canonical.to_str().unwrap()).is_err());
    assert!(f.folders.resolve_folder(existing.to_str().unwrap()).is_err());
}

// 同じ名前のファイルがあるときも、作らない。
#[test]
fn does_not_create_when_file_with_same_name_exists() {
    let f = fixture();
    fs::write(f.books.join("2026_架空.keiricho"), "ファイルの中身").unwrap();

    assert!(create_new_year_folder(&f.folders, &f.books.join("2026_架空")).is_err());

    assert_eq!(fs::read_to_string(f.books.join("2026_架空.keiricho")).unwrap(), "ファイルの中身");
}

// 置く場所（親のフォルダ）がないときは、作らない（途中のフォルダを勝手に作らない）。
#[test]
fn does_not_create_when_parent_is_missing() {
    let f = fixture();

    assert!(create_new_year_folder(&f.folders, &f.books.join("none/2026_架空")).is_err());

    assert!(!f.books.join("none").exists());
}
