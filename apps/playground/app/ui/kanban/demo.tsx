"use client";

import { Kanban } from "@quickben/admin/kanban";
import { Button, Input, Label, Select } from "@quickben/admin/ui";
import { useRef, useState } from "react";

const stages = [
  { id: "planned", title: "Planned" },
  { id: "draft", title: "Writing" },
  { id: "review", title: "In review" },
  { id: "live", title: "Published" },
] as const;

type Stage = (typeof stages)[number]["id"];
type Story = { id: string; title: string; section: string; author: string; stage: Stage };

const stories: Story[] = [
  {
    id: "01",
    title: "Getting around Lisbon by tram",
    section: "City guide",
    author: "Leo Chen",
    stage: "planned",
  },
  {
    id: "02",
    title: "A weekend on the Atlantic coast",
    section: "Travel",
    author: "Rosa Vidal",
    stage: "planned",
  },
  {
    id: "03",
    title: "Five walks along the river",
    section: "Outdoors",
    author: "Mia Cruz",
    stage: "planned",
  },
  {
    id: "04",
    title: "The last bookbinders of Porto",
    section: "People",
    author: "Nina Park",
    stage: "draft",
  },
  {
    id: "05",
    title: "A local guide to the fish market",
    section: "Food",
    author: "Rosa Vidal",
    stage: "draft",
  },
  {
    id: "06",
    title: "Inside the tile workshops",
    section: "Culture",
    author: "Leo Chen",
    stage: "review",
  },
  {
    id: "07",
    title: "The baker on Rua do Sol",
    section: "People",
    author: "Mia Cruz",
    stage: "live",
  },
  {
    id: "08",
    title: "Where to hear live fado",
    section: "City guide",
    author: "Nina Park",
    stage: "live",
  },
];

export function KanbanDemo() {
  const [items, setItems] = useState(stories);
  const [flat, setFlat] = useState(false);
  const [current, setCurrent] = useState<Story>();
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  function open(story?: Story) {
    dialog.current?.querySelector("form")?.reset();
    setCurrent(story);
    dialog.current?.showModal();
  }

  return (
    <>
      <header>
        <div>
          <p>Quickben / Kanban</p>
          <h1>Editorial calendar</h1>
        </div>
        <Button
          onClick={() => {
            open();
          }}
        >
          + New story
        </Button>
      </header>
      <div className="kanban-demo-tools">
        <Button
          size="sm"
          variant={flat ? "ghost" : "secondary"}
          aria-pressed={!flat}
          onClick={() => {
            setFlat(false);
          }}
        >
          Cards
        </Button>
        <Button
          size="sm"
          variant={flat ? "secondary" : "ghost"}
          aria-pressed={flat}
          onClick={() => {
            setFlat(true);
          }}
        >
          Dividers
        </Button>
        <span role="status">{notice}</span>
      </div>
      <Kanban
        label="Stories by status"
        variant={flat ? "dividers" : "cards"}
        columns={stages.map((stage) => ({
          ...stage,
          items: items.filter((item) => item.stage === stage.id),
        }))}
        getItemId={(story) => story.id}
        getItemLabel={(story) => story.title}
        onOpen={open}
        onMove={({ item, to }) => {
          setItems((list) =>
            list.map((story) => (story.id === item.id ? { ...story, stage: to } : story)),
          );
          setNotice(item.title + " → " + (stages.find((stage) => stage.id === to)?.title ?? to));
        }}
        renderCard={(story) => (
          <span className="kanban-demo-story">
            <small>{story.section}</small>
            <strong>{story.title}</strong>
            <span>
              <b>
                {story.author
                  .split(" ")
                  .map((part) => part[0])
                  .join("")}
              </b>
              {story.author}
            </span>
          </span>
        )}
      />
      <p>Changes are local to this demo. Reload to reset the board.</p>
      <dialog ref={dialog} aria-labelledby="story-title">
        <form
          key={current?.id ?? items.length}
          method="dialog"
          onSubmit={(event) => {
            const data = new FormData(event.currentTarget);
            const title = data.get("title");
            if (typeof title !== "string") return;
            const story: Story = {
              id: current?.id ?? String(items.length + 1),
              title: title.trim(),
              section: current?.section ?? "Travel",
              author: current?.author ?? "Editorial team",
              stage: stages.find((stage) => stage.id === data.get("stage"))?.id ?? "planned",
            };
            setItems(
              current
                ? items.map((item) => (item.id === current.id ? story : item))
                : [...items, story],
            );
            setNotice("Saved " + story.title);
          }}
        >
          <h2 id="story-title">{current ? "Edit story" : "New story"}</h2>
          <Label htmlFor="title">Title</Label>
          <Input name="title" id="title" required pattern=".*\S.*" defaultValue={current?.title} />
          <Label htmlFor="stage">Status</Label>
          <Select name="stage" id="stage" defaultValue={current?.stage ?? "planned"}>
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.title}
              </option>
            ))}
          </Select>
          <footer>
            <Button variant="ghost" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
