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
      <div className="min-w-0 rounded-xl border bg-card text-card-foreground">
        {state.status === "loading" && <TableLoading />}
        {state.status === "error" && state.feedback}
        {state.status === "ready" && (
          <Table scrollLabel={caption}>
            <TableCaption className="sr-only">{caption}</TableCaption>
            <TableHeader>
              <TableRow>
                {columns.map((column) => (
                  <TableHead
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
                    <TableCell key={column.id}>{column.cell(row)}</TableCell>
                  ))}
                </TableRow>
              ))}
              {state.rows.length === 0 && (
                <TableRow>
                  <TableCell
                    className="whitespace-normal"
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
