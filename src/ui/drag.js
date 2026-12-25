// つまんで動かす操作。動かすと要素が入れ替わって指の追跡が切れることがあるので、画面全体で受ける
export function track(move, end) {
  const stop = e => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', stop);
    removeEventListener('pointercancel', stop);
    end(e.type === 'pointerup');
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', stop);
  addEventListener('pointercancel', stop);
}
