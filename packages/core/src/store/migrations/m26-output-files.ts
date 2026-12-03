export const OUTPUT_FILES_SQL = `
ALTER TABLE quest_steps ADD COLUMN output_file TEXT;
ALTER TABLE quest_steps ADD COLUMN output_chars INTEGER;
`;
