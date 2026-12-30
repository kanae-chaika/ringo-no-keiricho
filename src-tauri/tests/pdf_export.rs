// 保存の窓で選んだ PDF のファイルへの書き込み。窓と WebView の印刷は出さず、選ばれた場所と、一時ファイルへ書く関数を渡して確かめる。
// 書く先の決まりは CSV と同じ（拡張子を付ける・付けた名前の既にあるファイルは上書きしない・年度のフォルダの中は断る）。
use std::fs;
use std::path::Path;

use ringo_no_keiricho_lib::pdf_export::write_pdf;

const PDF: &[u8] = b"%PDF-1.4 fake";

// フォルダの直下の名前の一覧（並べ替え済み）
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

// WebView の印刷の代わり。渡された一時ファイルの場所へ書く
fn write_fake_pdf(temp: &Path, _: &Path) -> Result<(), String> {
    fs::write(temp, PDF).map_err(|error| error.to_string())
}

#[test]
fn adds_pdf_extension_when_missing_and_writes_pdf() {
    let dir = tempfile::tempdir().unwrap();

    write_pdf(&dir.path().join("2026年_仕訳日記帳"), write_fake_pdf).unwrap();

    assert_eq!(names(dir.path()), ["2026年_仕訳日記帳.pdf"]);
    assert_eq!(fs::read(dir.path().join("2026年_仕訳日記帳.pdf")).unwrap(), PDF);
}

#[test]
fn keeps_chosen_extension() {
    for (given, expected) in [
        ("a.pdf", "a.pdf"),
        ("a.PDF", "a.PDF"),
        // 名前の中の「.」のあとは拡張子とみなさず、PDF 以外のファイルを作らない
        ("2026年_総勘定元帳_A.B", "2026年_総勘定元帳_A.B.pdf"),
    ] {
        let dir = tempfile::tempdir().unwrap();

        write_pdf(&dir.path().join(given), write_fake_pdf).unwrap();

        assert_eq!(names(dir.path()), [expected], "{given:?}");
    }
}

// 付けた名前は、OS の窓が上書きを確認していない。
#[test]
fn does_not_overwrite_file_whose_name_comes_from_added_extension() {
    let dir = tempfile::tempdir().unwrap();
    let existing = dir.path().join("2026年_仕訳日記帳.pdf");
    fs::write(&existing, "前のファイル").unwrap();
    let mut is_written = false;

    let result = write_pdf(&dir.path().join("2026年_仕訳日記帳"), |temp, target| {
        is_written = true;
        write_fake_pdf(temp, target)
    });

    assert!(result.is_err());
    assert!(!is_written, "上書きしないと決まる前に PDF を書いた");
    assert_eq!(fs::read_to_string(&existing).unwrap(), "前のファイル");
    assert_eq!(names(dir.path()), ["2026年_仕訳日記帳.pdf"]);
}

// 上書きの確認は OS の窓がするので、選ばれた名前のファイルがあれば置き換える。
#[test]
fn overwrites_chosen_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.pdf");
    fs::write(&path, "前のファイル").unwrap();

    write_pdf(&path, write_fake_pdf).unwrap();

    assert_eq!(fs::read(&path).unwrap(), PDF);
    assert_eq!(names(dir.path()), ["a.pdf"]);
}

#[test]
fn rejects_inside_year_folder_without_writing() {
    let base = tempfile::tempdir().unwrap();
    let book = base.path().join("2026_サンプル事業所.keiricho");
    fs::create_dir_all(book.join("backups")).unwrap();
    fs::write(book.join("2026.json"), "帳簿").unwrap();

    for chosen in [book.join("out.pdf"), book.join("out"), book.join("backups/out.pdf")] {
        let mut is_written = false;
        let result = write_pdf(&chosen, |temp, target| {
            is_written = true;
            write_fake_pdf(temp, target)
        });
        let error = result.unwrap_err();
        assert!(error.starts_with("帳簿の中には書き出せません"), "{error}");
        assert!(!is_written, "{chosen:?} に書いた");
    }

    assert_eq!(names(&book), ["2026.json", "backups"]);
    assert!(names(&book.join("backups")).is_empty());
}

// 印刷が失敗したら、一時ファイルも、付けた名前で確保した空のファイルも残さない。前のファイルは元のまま。
#[test]
fn leaves_no_files_when_printing_fails() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("a.pdf"), "前のファイル").unwrap();
    let fail = |_: &Path, _: &Path| Err::<(), String>("架空の印刷の失敗".to_string());

    assert_eq!(write_pdf(&dir.path().join("b"), fail), Err("架空の印刷の失敗".to_string()));
    assert_eq!(write_pdf(&dir.path().join("a.pdf"), fail), Err("架空の印刷の失敗".to_string()));

    assert_eq!(names(dir.path()), ["a.pdf"]);
    assert_eq!(fs::read_to_string(dir.path().join("a.pdf")).unwrap(), "前のファイル");
}

// 印刷が書くのは一時ファイルで、選ばれた名前のファイルには、書けたあとで差し替える。
#[test]
fn writes_to_temporary_file_next_to_target() {
    let dir = tempfile::tempdir().unwrap();
    let mut written_to = None;

    let target = dir.path().canonicalize().unwrap().join("a.pdf");
    write_pdf(&dir.path().join("a"), |temp, destination| {
        assert_eq!(destination, target);
        written_to = Some(temp.to_path_buf());
        write_fake_pdf(temp, destination)
    })
    .unwrap();

    let temp = written_to.unwrap();
    assert_ne!(temp, dir.path().join("a.pdf"));
    assert_eq!(temp.parent().unwrap().canonicalize().unwrap(), dir.path().canonicalize().unwrap());
    assert_eq!(names(dir.path()), ["a.pdf"]);
}

#[test]
fn reports_final_pdf_path_when_temporary_file_cannot_be_created() {
    let dir = tempfile::tempdir().unwrap();
    let chosen = dir.path().join("a".repeat(255 - ".pdf".len()));
    let error = write_pdf(&chosen, |_, _| panic!("一時ファイルを作れないときは印刷しない")).unwrap_err();
    let target = dir.path().canonicalize().unwrap().join(chosen.file_name().unwrap()).with_extension("pdf");

    assert!(error.starts_with(&format!("一時ファイルを作れません（{}）: ", target.display())), "{error}");
    assert_eq!(error.matches(target.to_str().unwrap()).count(), 1);
    assert!(names(dir.path()).is_empty());
}
