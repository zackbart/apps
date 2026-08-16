INSERT OR IGNORE INTO crew_memberships (id,crew_id,user_id,role,joined_at,data_json)
SELECT document_id,
       json_extract(data_json,'$.crewId'),
       document_id,
       json_extract(data_json,'$.role'),
       json_extract(data_json,'$.joinedAt'),
       data_json
FROM legacy_documents
WHERE collection_name='crew_memberships'
  AND json_extract(data_json,'$.crewId') IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS crew_memberships_user_unique_idx ON crew_memberships(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS challenge_participants_challenge_user_idx ON challenge_participants(challenge_id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS reactions_user_target_emoji_idx ON reactions(user_id,target_type,target_id,emoji);
