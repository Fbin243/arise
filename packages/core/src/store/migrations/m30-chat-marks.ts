export const CHAT_MARKS_SQL = `
ALTER TABLE chats ADD COLUMN pinned_at INTEGER;
ALTER TABLE chats ADD COLUMN done_at INTEGER;
`;
