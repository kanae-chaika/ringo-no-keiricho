// 開く窓で選んだ、取り込むファイル1つの中身を読む（docs/requirements/要件定義.md 7章・12章）。
// 年度のフォルダの外を読める、ただ1つの例外なので、読むのは選ばれたファイル1つだけにする。書かない。選んだ場所は覚えない。
// 中身は解釈せず、バイト列のまま画面へ返す（読み方は TypeScript の core/io が受け持つ）。
use std::fs::File;
use std::io::Read;
use std::path::Path;

// 読むファイルの大きさの上限（64MiB）。core/io/importResult.ts の MAX_IMPORT_BYTES と同じ値
pub const MAX_IMPORT_BYTES: u64 = 64 * 1024 * 1024;

// 画面へ返すバイト列の、先頭の1バイト（src/storage/tauriStorage.ts の pickImportFile と同じ値）
const CANCELED: u8 = 0;
const TOO_LARGE: u8 = 1;
const PICKED: u8 = 2;

#[derive(Debug, PartialEq)]
pub enum ImportFileRead {
    // 選んだファイルの名前（場所は含めない）と中身
    Picked { name: String, bytes: Vec<u8> },
    // 上限を超えるので、読まなかった
    TooLarge,
}

// 選ばれたファイルを、読み取り専用で開いて読む。上限を超えるファイルは、中身を読まずに TooLarge を返す
pub fn read_import_file(chosen: &Path) -> Result<ImportFileRead, String> {
    read_with_limit(chosen, MAX_IMPORT_BYTES)
}

// 上限を変えて読む（上限の確かめを、小さいファイルで試すため）
pub fn read_with_limit(chosen: &Path, limit: u64) -> Result<ImportFileRead, String> {
    let Some(name) = chosen.file_name() else {
        return Err(format!("ファイルの名前がありません: {}", chosen.display()));
    };
    let file = File::open(chosen).map_err(|error| format!("ファイルを開けません（{}）: {error}", chosen.display()))?;
    // 大きさは、開いたファイルで確かめる（確かめてから開くまでの間に、別のファイルへ入れ替えられないように）
    let metadata = file.metadata().map_err(|error| format!("ファイルを確かめられません（{}）: {error}", chosen.display()))?;
    if !metadata.is_file() {
        return Err(format!("ファイルではありません: {}", chosen.display()));
    }
    if metadata.len() > limit {
        return Ok(ImportFileRead::TooLarge);
    }
    // 確かめたあとに大きくなったファイルも、上限を超えては読まない
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).map_err(|error| format!("ファイルを読めません（{}）: {error}", chosen.display()))?;
    if bytes.len() as u64 > limit {
        return Ok(ImportFileRead::TooLarge);
    }
    Ok(ImportFileRead::Picked { name: name.to_string_lossy().into_owned(), bytes })
}

// 画面へ返すバイト列にする。read が None なら、窓で選ばなかった。
//   選ばなかった: [0]
//   上限を超えた: [1]
//   読んだ:       [2] + 名前の UTF-8 のバイト数（4バイト、リトルエンディアン）+ 名前 + 中身
pub fn encode_import_file(read: Option<ImportFileRead>) -> Result<Vec<u8>, String> {
    match read {
        None => Ok(vec![CANCELED]),
        Some(ImportFileRead::TooLarge) => Ok(vec![TOO_LARGE]),
        Some(ImportFileRead::Picked { name, bytes }) => {
            let name_length = u32::try_from(name.len()).map_err(|_| "ファイルの名前が長すぎます".to_string())?;
            let mut encoded = Vec::with_capacity(1 + 4 + name.len() + bytes.len());
            encoded.push(PICKED);
            encoded.extend_from_slice(&name_length.to_le_bytes());
            encoded.extend_from_slice(name.as_bytes());
            encoded.extend_from_slice(&bytes);
            Ok(encoded)
        }
    }
}
