import type { Notification } from "../notifications";
import { navigate } from "../router";
import { ghostButton } from "../ui";
import { Pager, usePaging } from "./Pager";

function notificationText(item: Notification): string {
  return `${item.title}\n${item.text}`;
}

export function NotificationList({ items, onRead }: { items: Notification[]; onRead: (keys: string[]) => void }) {
  const paging = usePaging(items, "Notifications", "", notificationText);
  return <section aria-label="Notification history" ref={paging.findRef} className="flex flex-col gap-3">
    <button type="button" className={ghostButton} onClick={() => onRead(items.filter((item) => !item.read).map((item) => item.key))}>Mark all read</button>
    {items.length === 0 && <p>No notifications yet</p>}
    {paging.rows.map((item) => <article key={item.key} {...paging.findProps(item)} className="border border-line p-3">
      <div className="font-medium">{item.title}</div>
      <p className="my-2 wrap-anywhere">{item.text}</p>
      <div className="text-xs text-muted">{new Date(item.createdAt).toLocaleString()} · {item.read ? "Read" : "Unread"}</div>
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        {!item.read && <button type="button" className={ghostButton} onClick={() => onRead([item.key])}>Dismiss</button>}
        <button type="button" className={ghostButton} onClick={() => { onRead([item.key]); navigate("quests", item.questId); }}>Open quest</button>
      </div>
    </article>)}
    <Pager {...paging.pager} />
  </section>;
}
