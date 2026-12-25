// 現場の住所と連絡先。電話番号だけのときは、押すと電話をかけられる
export const SitePlace = ({ s, quiet }) =>
  s.addr || s.tel ? (
    <p className="sub">
      届け先　{s.addr}
      {s.addr && s.tel ? '　' : ''}
      {/^[\d+() -]+$/.test(s.tel) ? <a href={`tel:${s.tel.replace(/[^\d+]/g, '')}`}>{s.tel}</a> : s.tel}
    </p>
  ) : quiet ? null : (
    <p className="sub">届け先の住所は、まだ入っていません。</p>
  );
