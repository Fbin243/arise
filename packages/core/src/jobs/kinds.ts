export const JOB_QUEST_RUN = "quest.run";
export const JOB_QUEST_TIMER = "quest.timer";
export const JOB_QUEST_ADVANCE = "quest.advance";
export const JOB_EVENT_MATCHED = "event.matched";
export const JOB_HANDLER = "handler.retry";
export const JOB_TRIGGER = "trigger.run";
export const JOB_CRON = "cron.run";
export const JOB_WATCH = "watch.run";
export const JOB_WAIT_RESOLVE = "wait.resolve";
export const JOB_CHILD_DONE = "quest.child_done";
export const JOB_QUEST_STOP = "quest.stop";
export const JOB_QUEST_CANCELLED = "quest.cancelled";

export const JOB_KINDS = [
  JOB_QUEST_RUN,
  JOB_QUEST_TIMER,
  JOB_QUEST_ADVANCE,
  JOB_EVENT_MATCHED,
  JOB_HANDLER,
  JOB_TRIGGER,
  JOB_CRON,
  JOB_WATCH,
  JOB_WAIT_RESOLVE,
  JOB_CHILD_DONE,
  JOB_QUEST_STOP,
  JOB_QUEST_CANCELLED,
] as const;
