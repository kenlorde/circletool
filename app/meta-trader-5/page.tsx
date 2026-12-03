import { CategoryToolPage } from '@/components/custom/category-tool-page';
export default function MetaTrader5Page() {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
  return <CategoryToolPage src={`${base}/mt5-terminal/index.html`} title="Meta Trader 5" />;
}
