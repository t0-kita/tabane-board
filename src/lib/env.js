// 開いている環境。画面の幅は、開いたときに一度だけ見る
export const EMB = self !== top; // 埋め込み表示。印刷とファイルの保存が使えない
export const SEE = EMB || matchMedia('(max-width:720px)').matches; // スマホでは、書類を画面で見せてから印刷を選ぶ
export const NOTE = SEE ? '納品書を見る' : '納品書を印刷する';
export const BILL = SEE ? '請求書を見る' : '請求書を印刷する';
export const QUOTE = SEE ? '見積書を見る' : '見積書を印刷する';
export const REPLY = SEE ? '回答書を見る' : '回答書を印刷する';
export const PO = SEE ? '発注書を見る' : '発注書を印刷する';
