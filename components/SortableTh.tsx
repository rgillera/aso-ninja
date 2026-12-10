// Clickable, sortable table header: shows ↑/↓ on the active column. Shared by
// the keyword and Search Ads tables, which used to each define their own copy
// inside the table component (recreated on every render).
export function SortableTh<K extends string>({ col, label, className = "", sortKey, sortAsc, onSort }: {
  col: K; label: string; className?: string;
  sortKey: K; sortAsc: boolean; onSort: (col: K) => void;
}) {
  return (
    <th
      className={`px-3 py-2.5 text-left text-xs font-medium text-gray-500 cursor-pointer select-none hover:text-gray-300 light:hover:text-gray-700 transition-colors whitespace-nowrap ${className}`}
      onClick={() => onSort(col)}
    >
      {label}{sortKey === col ? (sortAsc ? " ↑" : " ↓") : ""}
    </th>
  );
}
