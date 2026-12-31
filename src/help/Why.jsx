// いまの画面の使い方と言葉。GUIDE に無い画面は、近い仕事のものを出す
import { GUIDE, wordMap, Steps, WordList } from './guide.jsx';
import { useApp, closeDlg } from '../store.js';
import { Dialog } from '../ui/Dialog.jsx';

const NEAR = {
  import: 'order',
  stock: 'buy',
  log: 'buy',
  lots: 'buy',
  plan: 'machine',
  defect: 'machine',
  cost: 'result',
  yield: 'result',
  stops: 'result',
  oee: 'result',
  party: 'member',
  truck: 'member',
  price: 'member',
  backup: 'member',
  calendar: 'member',
  notify: 'member',
};
export function WhyDialog() {
  const { view } = useApp(),
    g = GUIDE.find(x => x[1] === (NEAR[view] || view)) || GUIDE[0],
    W = wordMap();
  return (
    <Dialog name="why" className="wide" aria-labelledby="whyH">
      <h2 id="whyH">{g[0]}</h2>
      <Steps list={g[3]} />
      <WordList list={g[4].map(w => W.get(w)).filter(Boolean)} />
      <div className="row">
        <button className="go" onClick={() => closeDlg('why')}>
          閉じる
        </button>
        <a href="#word">すべての使い方と言葉を見る</a>
      </div>
    </Dialog>
  );
}
