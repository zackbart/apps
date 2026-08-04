ALTER TABLE readers ADD COLUMN font_preference TEXT NOT NULL DEFAULT 'lexend'
  CHECK (font_preference IN ('lexend', 'crimson-pro', 'lora', 'eb-garamond', 'cardo'));
