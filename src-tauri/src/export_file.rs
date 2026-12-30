// 保存の窓で選んだファイル（CSV・PDF）へ書き出すときの、書く先の決まり。CSV と PDF で同じにする（docs/requirements/要件定義.md 5.6・5.9）。
// 年度のフォルダの外に書ける、ただ1つの例外（要件定義.md 12章）なので、書くのは選ばれたファイル1つだけにする。
use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::path::Path;

use crate::paths::{canonicalize, is_inside_year_folder, with_extension_if_missing};

// 拡張子が無ければ付け、年度のフォルダの中なら断り、付けた名前は先に確保してから、write に書く先を渡す。
// write が失敗したら、確保した空のファイルを残さない。
pub(crate) fn write_export(chosen: &Path, extension: &str, write: impl FnOnce(&Path) -> Result<(), String>) -> Result<(), String> {
    let named = with_extension_if_missing(chosen, extension);
    let (Some(parent), Some(name)) = (named.parent(), named.file_name()) else {
        return Err(format!("ファイルの名前がありません: {}", chosen.display()));
    };
    // リンクを通って年度のフォルダの中に入るものも断れるように、実際の場所で確かめる
    let parent = canonicalize(parent)?;
    if is_inside_year_folder(&parent) {
        return Err(format!("帳簿の中には書き出せません: {}", chosen.display()));
    }
    let target = parent.join(name);

    // 上書きの確認は OS の窓がするが、窓が見たのは選ばれた名前だけ。拡張子を付けた名前は、空のファイルを作って先に確保する
    // （有無を調べてから書くと、その間にできたファイルを上書きしてしまう）
    let is_reserved = named != chosen;
    if is_reserved {
        reserve(&target)?;
    }
    write(&target).inspect_err(|_| {
        if is_reserved {
            let _ = fs::remove_file(&target);
        }
    })
}

fn reserve(target: &Path) -> Result<(), String> {
    match OpenOptions::new().write(true).create_new(true).open(target) {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {
            Err(format!("同じ名前のファイルが既にあるので、書き出しませんでした: {}", target.display()))
        }
        Err(error) => Err(format!("ファイルを作れません（{}）: {error}", target.display())),
    }
}
