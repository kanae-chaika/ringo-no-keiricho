import { describe, expect, it } from 'vitest'
import { describeSaveFailure } from '../../src/stores/errorText'

// 文字は、Rust のコマンド（src-tauri/src/storage.rs・paths.rs）が返す形
const TEMP = '一時ファイルを作れない（/架空/2026_架空の事業所.keiricho/2026.json.tmp-d_aaaaaaaaaaaa）'

describe('帳簿を保存できなかった理由の文', () => {
  const permission = '帳簿に書き込む許可がありません。帳簿のアクセス権とロックを確かめてください。'
  const missing = '帳簿が、元の場所に見つかりません。移動したり名前を変えたりした場合は元に戻してください。外付けのディスクにあるときは、つなぎ直してください。'
  const diskFull = '保存先のディスクの空き容量が足りません。いらないファイルを消して空きを増やすと、保存できます。'
  const diskUnreachable = '保存先のディスクを読み書きできません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。'

  it.each([
    [1, 'Operation not permitted', permission],
    [2, 'No such file or directory', missing],
    [5, 'Input/output error', diskUnreachable],
    [6, 'Device not configured', diskUnreachable],
    [13, 'Permission denied', permission],
    [19, 'Operation not supported by device', diskUnreachable],
    [28, 'No space left on device', diskFull],
    [30, 'Read-only file system', '保存先のディスクが、読み出し専用になっています。書き込めるようにすると、保存できます。'],
    [60, 'Operation timed out', diskUnreachable],
    [69, 'Disc quota exceeded', diskFull],
  ])('番号 %i の理由を表示する', (code, raw, expected) => {
    expect(describeSaveFailure(`${TEMP}: ${raw} (os error ${code})`)).toBe(expected)
  })

  it('分からない失敗は、元の文を付ける', () => {
    expect(describeSaveFailure(new Error('書き込めない'))).toBe('原因が分かりませんでした。エラーの内容: 書き込めない')
    expect(describeSaveFailure(`${TEMP}: Unknown (os error 999)`)).toContain('os error 999')
  })

  it('選んだ記録がない場合は、場所の末尾がエラー番号の形でも登録の拒否として伝える', () => {
    const folder = '/架空/帳簿 (os error 13)'
    const reason = 'この帳簿を選んだ記録がありません。'
    const error = `${reason}: ${folder}`
    expect(describeSaveFailure(error, folder)).toBe(reason)
    expect(describeSaveFailure(error)).toBe(error)
  })

  it.each([
    'ファイルを差し替えられない（/架空/(os error 28)/2026.json）',
    '書き込めない (os error 28',
    '書き込めない (os error XX)',
    '書き込めない (os error 28) details',
  ])('末尾の完全な番号だけを失敗の番号と読む（%s）', (raw) => {
    expect(describeSaveFailure(raw)).toBe(`原因が分かりませんでした。エラーの内容: ${raw}`)
  })
})
