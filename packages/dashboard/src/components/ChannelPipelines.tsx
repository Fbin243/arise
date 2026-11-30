import { useState } from "react";
import type { RoutesView } from "../api";
import { channelRouteSnippet } from "../routes-text";
import { button, hint } from "../ui";
import { ActionLabel } from "./Icon";
import { Pager, usePaging } from "./Pager";
import { Badge } from "./Badge";

type ChannelPipeline = RoutesView["channels"][number];

const text = (channel: ChannelPipeline): string => `${channel.id}\n${channel.pipeline}`;

function CopyRoute({ channel }: { channel: ChannelPipeline }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(channelRouteSnippet(channel));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button type="button" className={button} onClick={() => void copy()}>
      <ActionLabel icon={copied ? "check" : "clipboard"} label={copied ? "Route copied" : `Copy route for ${channel.id}`} />
    </button>
  );
}

export function ChannelPipelines({ channels }: { channels: readonly ChannelPipeline[] }) {
  const paging = usePaging(channels, "Channel pipelines", "", text);
  return (
    <>
      <p className="flex items-center gap-2 text-sm text-muted">
        <Badge tone="warn">deprecated</Badge>
        These channels pick a pipeline before the routes above are checked. Move each one into a route, placed first, so the order is visible.
      </p>
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-2 p-0 font-mono text-md">
        {paging.rows.map((channel) => (
          <li key={channel.id} {...paging.findProps(channel)} className="flex flex-wrap items-center gap-2">
            <span>{`${channel.id} → ${channel.pipeline}`}</span>
            <CopyRoute channel={channel} />
          </li>
        ))}
      </ul>
      <Pager {...paging.pager} />
      <p className={hint}>The copied route matches requests whose channel is the channel id.</p>
    </>
  );
}
