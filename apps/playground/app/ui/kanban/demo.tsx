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

const storyDetails: [title: string, section: string, author: string, stage: Stage][] = [
  ["Getting around Lisbon by tram", "City guide", "Leo Chen", "planned"],
  ["A weekend on the Atlantic coast", "Travel", "Rosa Vidal", "planned"],
  ["Five walks along the river", "Outdoors", "Mia Cruz", "planned"],
  ["The last bookbinders of Porto", "People", "Nina Park", "draft"],
  ["A local guide to the fish market", "Food", "Rosa Vidal", "draft"],
  ["Inside the tile workshops", "Culture", "Leo Chen", "review"],
  ["The baker on Rua do Sol", "People", "Mia Cruz", "live"],
  ["Where to hear live fado", "City guide", "Nina Park", "live"],
];

const stories = storyDetails.map(([title, section, author, stage], index): Story => ({
  id: String(index + 1).padStart(2, "0"),
  title,
  section,
  author,
  stage,
}));

export function KanbanDemo() {
  const [items, setItems] = useState(stories);
  const [flat, setFlat] = useState(false);
  const [current, setCurrent] = useState<Story>();
  const [draft, setDraft] = useState({ title: "", stage: "planned" });
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  function open(story?: Story) {
    setCurrent(story);
    setDraft(story ?? { title: "", stage: "planned" });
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
          method="dialog"
          onSubmit={() => {
            const story: Story = {
              id: current?.id ?? String(items.length + 1),
              title: draft.title.trim(),
              section: current?.section ?? "Travel",
              author: current?.author ?? "Editorial team",
              stage: stages.find((stage) => stage.id === draft.stage)?.id ?? "planned",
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
          <Input
            name="title"
            id="title"
            required
            pattern=".*\S.*"
            value={draft.title}
            onChange={(event) => {
              setDraft({ ...draft, title: event.currentTarget.value });
            }}
          />
          <Label htmlFor="stage">Status</Label>
          <Select
            name="stage"
            id="stage"
            value={draft.stage}
            onChange={(event) => {
              setDraft({ ...draft, stage: event.currentTarget.value });
            }}
          >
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
