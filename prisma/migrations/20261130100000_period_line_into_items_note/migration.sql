-- The billing-period sentence moves into "itemsNote" as ordinary, editable
-- text. Invoices that printed it from the structured dates
-- ("showPeriodLine" on, both dates set) get the identical sentence written
-- as the first line of their items note, above any existing note text, so
-- every document keeps the same wording, in the same place.
UPDATE "Invoice"
SET "itemsNote" = 'Covers services rendered '
    || to_char("periodStart", 'Mon FMDD, YYYY')
    || ' – '
    || to_char("periodEnd", 'Mon FMDD, YYYY')
    || '.'
    || COALESCE(E'\n' || NULLIF(btrim("itemsNote"), ''), '')
WHERE "showPeriodLine" = true
  AND "periodStart" IS NOT NULL
  AND "periodEnd" IS NOT NULL;

-- AlterTable
ALTER TABLE "Invoice" DROP COLUMN "showPeriodLine";
