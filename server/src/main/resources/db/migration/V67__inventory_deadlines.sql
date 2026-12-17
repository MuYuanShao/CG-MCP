ALTER TABLE drug_inventory_batch
  ADD COLUMN contract_expiry DATE NULL,
  ADD COLUMN ordinary_deadline DATE NULL,
  ADD COLUMN return_months INT NULL,
  ADD COLUMN near_deadline DATE NULL;
