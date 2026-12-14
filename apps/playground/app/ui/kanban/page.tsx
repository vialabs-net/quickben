import "@quickben/admin/styles.css";
import "./demo.css";

import { KanbanDemo } from "./demo";

export const metadata = { title: "Kanban · Quickben Playground" };

export default function KanbanPage() {
  return (
    <main className="qb-root kanban-demo">
      <KanbanDemo />
    </main>
  );
}
