// RingoKeiriTien から取り込むファイルが、帳簿ファイル（.tien）か書き出しテキストかを、中身で見分ける（拡張子は見ない）。
// 先頭が typedstream の印なら .tien、そうでなければ書き出しテキストとして扱う（読めるかどうかは、それぞれの読み取りが確かめる）。
import { hasTypedstreamSignature } from './typedstream'

export type RingoFileKind = 'tien' | 'text'

export function detectRingoFile(bytes: Uint8Array): RingoFileKind {
  return hasTypedstreamSignature(bytes) ? 'tien' : 'text'
}
