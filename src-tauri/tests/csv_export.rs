// 保存の窓で選んだ CSV のファイルへの書き込み。窓は出さず、選ばれた場所を渡して確かめる。
// 中身は変えずに書き、失敗したときは、既にあるファイルを元のまま残し、途中のファイルを残さない。
use std::fs;
use std::path::Path;

use ringo_no_keiricho_lib::csv_export::write_csv;

const TEXT: &str = "番号,日付";

// フォルダの直下の名前の一覧（並べ替え済み）
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

#[test]
fn writes_text_with_bom_and_crlf_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("2027年_仕訳日記帳.csv");
    let text = "\u{feff}番号,摘要\r\n1,\"りんご\nみかん\"\r\n";

    write_csv(&path, text).unwrap();

    assert_eq!(fs::read(&path).unwrap(), text.as_bytes());
    assert_eq!(names(dir.path()), ["2027年_仕訳日記帳.csv"]);
}

// BOM を付けるのは TypeScript の側なので、無い中身にも足さない。
#[test]
fn does_not_add_bom() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.csv");

    write_csv(&path, TEXT).unwrap();

    assert_eq!(fs::read(&path).unwrap(), TEXT.as_bytes());
}

// 上書きの確認は OS の窓がするので、選ばれた名前のファイルがあれば置き換える。
#[test]
fn overwrites_chosen_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.csv");
    fs::write(&path, "新しい中身よりも長い、古い中身").unwrap();

    write_csv(&path, TEXT).unwrap();

    assert_eq!(fs::read_to_string(&path).unwrap(), TEXT);
    assert_eq!(names(dir.path()), ["a.csv"]);
}

#[test]
fn adds_csv_extension_only_when_missing() {
    for (given, expected) in [
        ("2027年_仕訳日記帳", "2027年_仕訳日記帳.csv"),
        ("2027年_仕訳日記帳.csv", "2027年_仕訳日記帳.csv"),
        ("2027年_仕訳日記帳.CSV", "2027年_仕訳日記帳.CSV"),
        // 名前の中の「.」のあとは拡張子とみなさず、CSV 以外のファイルを作らない
        ("2027年_総勘定元帳_A.B", "2027年_総勘定元帳_A.B.csv"),
    ] {
        let dir = tempfile::tempdir().unwrap();

        write_csv(&dir.path().join(given), TEXT).unwrap();

        assert_eq!(names(dir.path()), [expected], "{given:?}");
        assert_eq!(fs::read_to_string(dir.path().join(expected)).unwrap(), TEXT, "{given:?}");
    }
}

// 付けた名前は、OS の窓が上書きを確認していない。
#[test]
fn does_not_overwrite_file_whose_name_comes_from_added_extension() {
    let dir = tempfile::tempdir().unwrap();
    let existing = dir.path().join("2027年_仕訳日記帳.csv");
    fs::write(&existing, "古い中身").unwrap();

    assert!(write_csv(&dir.path().join("2027年_仕訳日記帳"), TEXT).is_err());

    assert_eq!(fs::read_to_string(&existing).unwrap(), "古い中身");
    assert_eq!(names(dir.path()), ["2027年_仕訳日記帳.csv"]);
}

// 一時ファイルと同じ名前の、使う人のファイル
const USER_FILE_WITH_TEMP_NAME: &str = "a.csv.tmp-ringo-no-keiricho";

// 書くのは選ばれたファイル1つだけ。一時ファイルと同じ名前の、使う人のファイルにも触らない。
#[test]
fn keeps_user_file_with_temporary_file_name() {
    for chosen in ["a.csv", "a"] {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(USER_FILE_WITH_TEMP_NAME), "使う人のファイル").unwrap();

        write_csv(&dir.path().join(chosen), TEXT).unwrap();

        assert_eq!(names(dir.path()), ["a.csv", USER_FILE_WITH_TEMP_NAME], "{chosen:?}");
        assert_eq!(fs::read_to_string(dir.path().join("a.csv")).unwrap(), TEXT, "{chosen:?}");
        assert_eq!(fs::read_to_string(dir.path().join(USER_FILE_WITH_TEMP_NAME)).unwrap(), "使う人のファイル", "{chosen:?}");
    }
}

// 書き出しに失敗しても、一時ファイルと同じ名前の、使う人のファイルを消さない。
#[test]
fn keeps_user_file_with_temporary_file_name_when_writing_fails() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("a.csv");
    fs::create_dir(&folder).unwrap();
    fs::write(dir.path().join(USER_FILE_WITH_TEMP_NAME), "使う人のファイル").unwrap();

    assert!(write_csv(&folder, TEXT).is_err());

    assert_eq!(names(dir.path()), ["a.csv", USER_FILE_WITH_TEMP_NAME]);
    assert_eq!(fs::read_to_string(dir.path().join(USER_FILE_WITH_TEMP_NAME)).unwrap(), "使う人のファイル");
}

#[test]
fn rejects_inside_year_folder_without_changing_it() {
    for year_folder in ["2027_架空.keiricho", "2027_架空.KEIRICHO"] {
        let base = tempfile::tempdir().unwrap();
        let book = base.path().join(year_folder);
        let backups = book.join("backups");
        fs::create_dir_all(&backups).unwrap();
        fs::write(book.join("2027.json"), "帳簿").unwrap();
        fs::write(book.join("既にある.csv"), "古い中身").unwrap();

        for chosen in [book.join("a.csv"), book.join("a"), book.join("2027.json"), book.join("既にある.csv"), backups.join("a.csv")] {
            let error = write_csv(&chosen, TEXT).unwrap_err();
            assert!(error.starts_with("帳簿の中には書き出せません"), "{error}");
        }

        assert_eq!(names(&book), ["2027.json", "backups", "既にある.csv"]);
        assert!(names(&backups).is_empty());
        assert_eq!(fs::read_to_string(book.join("2027.json")).unwrap(), "帳簿");
        assert_eq!(fs::read_to_string(book.join("既にある.csv")).unwrap(), "古い中身");
    }
}

// 名前に keiricho が無いリンクを通っても、年度のフォルダの中には書かない。
#[cfg(unix)]
#[test]
fn rejects_link_into_year_folder() {
    let base = tempfile::tempdir().unwrap();
    let backups = base.path().join("2027_架空.keiricho/backups");
    fs::create_dir_all(&backups).unwrap();
    let link = base.path().join("link");
    std::os::unix::fs::symlink(&backups, &link).unwrap();

    assert!(write_csv(&link.join("a.csv"), TEXT).is_err());

    assert!(names(&backups).is_empty());
}

// 断るのは年度のフォルダの中だけ。隣や、名前の途中に keiricho を含むフォルダには書ける。
#[test]
fn writes_next_to_year_folder_and_in_similarly_named_folder() {
    let base = tempfile::tempdir().unwrap();
    fs::create_dir(base.path().join("2027_架空.keiricho")).unwrap();
    let similar = base.path().join("2027_架空.keirichoの書き出し");
    fs::create_dir(&similar).unwrap();

    for path in [base.path().join("a.csv"), similar.join("a.csv")] {
        write_csv(&path, TEXT).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), TEXT);
    }
}

// 置く場所が無いときは、フォルダを勝手に作らない。
#[test]
fn fails_when_parent_is_missing() {
    let dir = tempfile::tempdir().unwrap();

    assert!(write_csv(&dir.path().join("none/a.csv"), TEXT).is_err());
    assert!(write_csv(&dir.path().join("none/a"), TEXT).is_err());

    assert!(names(dir.path()).is_empty());
}

#[cfg(unix)]
#[test]
fn fails_in_read_only_folder_without_leaving_files() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let set_mode = |mode: u32| fs::set_permissions(dir.path(), fs::Permissions::from_mode(mode)).unwrap();
    set_mode(0o555);

    let with_extension = write_csv(&dir.path().join("a.csv"), TEXT);
    let without_extension = write_csv(&dir.path().join("b"), TEXT);
    // 確かめる前に戻す（失敗しても、一時フォルダを片づけられるように）
    set_mode(0o755);

    assert!(with_extension.is_err());
    assert!(without_extension.is_err());
    assert!(names(dir.path()).is_empty());
}

// 差し替えの段階で失敗しても、一時ファイルを残さない。
#[test]
fn fails_when_folder_has_chosen_name_without_leaving_files() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("a.csv");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("中のファイル"), "中身").unwrap();

    assert!(write_csv(&folder, TEXT).is_err());

    assert_eq!(names(dir.path()), ["a.csv"]);
    assert_eq!(names(&folder), ["中のファイル"]);
}

// ファイルの名前の長さの上限（255）ちょうどでは、後ろに文字を足す一時ファイルを作れない。書き込みの途中の失敗として使う。
fn longest_stem() -> String {
    "a".repeat(255 - ".csv".len())
}

#[test]
fn keeps_old_text_when_temporary_file_cannot_be_created() {
    let dir = tempfile::tempdir().unwrap();
    let name = format!("{}.csv", longest_stem());
    fs::write(dir.path().join(&name), "古い中身").unwrap();

    let error = write_csv(&dir.path().join(&name), TEXT).unwrap_err();
    let target = dir.path().canonicalize().unwrap().join(&name);
    assert!(error.starts_with(&format!("一時ファイルを作れません（{}）: ", target.display())), "{error}");
    assert_eq!(error.matches(target.to_str().unwrap()).count(), 1);

    assert_eq!(fs::read_to_string(dir.path().join(&name)).unwrap(), "古い中身");
    assert_eq!(names(dir.path()), [name]);
}

// 先にある一時ファイルの名前は上限内だが、次の連番を足すと上限を超える。
#[test]
fn reports_final_csv_path_when_numbered_temporary_file_cannot_be_created() {
    let dir = tempfile::tempdir().unwrap();
    let suffix = ".tmp-ringo-no-keiricho";
    let name = format!("{}.csv", "a".repeat(255 - ".csv".len() - suffix.len()));
    let temp_name = format!("{name}{suffix}");
    fs::write(dir.path().join(&temp_name), "前のファイル").unwrap();

    let error = write_csv(&dir.path().join(&name), TEXT).unwrap_err();
    let target = dir.path().canonicalize().unwrap().join(&name);

    assert!(error.starts_with(&format!("一時ファイルを作れません（{}）: ", target.display())), "{error}");
    assert_eq!(names(dir.path()), [temp_name]);
}

// 拡張子を付けた名前を先に確保していても、書けなければ空のファイルを残さない。
#[test]
fn leaves_no_empty_file_when_writing_fails_after_adding_extension() {
    let dir = tempfile::tempdir().unwrap();

    assert!(write_csv(&dir.path().join(longest_stem()), TEXT).is_err());

    assert!(names(dir.path()).is_empty());
}
