import type { Key, ReactNode } from "react";
import { TableLoading } from "@/shared/components/loading-state";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";

type Column<Row> = {
  id: string;
  heading: ReactNode;
  sort?: "ascending" | "descending";
  cell: (row: Row) => ReactNode;
};

type TableState<Row> =
  | { status: "ready"; rows: readonly Row[]; empty: ReactNode }
  | { status: "loading" }
  | { status: "error"; feedback: ReactNode };

export function DataTable<Row>({
  caption,
  columns,
  state,
  rowKey,
  toolbar,
  pagination,
}: {
  caption: string;
  columns: readonly Column<Row>[];
  state: TableState<Row>;
  rowKey: (row: Row) => Key;
  toolbar?: ReactNode;
  pagination?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-3">
      {toolbar}
      <div className="min-w-0 overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-card [&_[data-slot=state-message]]:rounded-none [&_[data-slot=state-message]]:border-0">
        {state.status === "loading" && <TableLoading />}
        {state.status === "error" && state.feedback}
        {state.status === "ready" && (
          <Table scrollLabel={caption}>
            <TableCaption className="sr-only">{caption}</TableCaption>
            <TableHeader>
              <TableRow className="bg-muted/60 hover:bg-muted/60">
                {columns.map((column) => (
                  <TableHead
                    className="h-11 px-4 font-medium text-dms-caption text-muted-foreground first:ps-5 last:pe-5"
                    aria-sort={column.sort}
                    key={column.id}
                    scope="col"
                  >
                    {column.heading}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.rows.map((row) => (
                <TableRow key={rowKey(row)}>
                  {columns.map((column) => (
                    <TableCell
                      className="px-4 py-3.5 first:ps-5 last:pe-5"
                      key={column.id}
                    >
                      {column.cell(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
              {state.rows.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    className="whitespace-normal p-0"
                    colSpan={columns.length}
                  >
                    {state.empty}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </div>
      {state.status === "ready" && pagination}
    </div>
  );
}
