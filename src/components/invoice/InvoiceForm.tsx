"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { invoiceSchema, type InvoiceInput } from "@/lib/validation/invoice";
import {
  previewInvoiceNumberAction,
  createInvoiceDraftAction,
  updateInvoiceDraftAction,
} from "@/actions/invoice.actions";
import { LineItemsEditor } from "@/components/invoice/LineItemsEditor";
import { FormField } from "@/components/shared/FormField";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { InvoiceAutofillData } from "@/services/invoiceService";
import {
  buildPeriodLineFromInputs,
  computeDueDate,
  hasStandardPeriodLine,
  insertPeriodLine,
  mentionsDates,
  replaceStandardPeriodLines,
} from "@/lib/invoicePeriod";
import { withReturnTo, resolveBackTarget } from "@/lib/backNavigation";
import type {
  DisplayCurrency,
  InvoicePeriodType,
  ProjectCurrencyMode,
} from "@/generated/prisma/client";
import { CalendarPlus, RefreshCw, Sparkles, X } from "lucide-react";
import { ImproveTextButton } from "@/components/invoice/ImproveTextButton";
import { updateNoteDatesAction } from "@/actions/aiText.actions";
import type { ImproveTextField } from "@/services/aiTextService";

export type InvoiceFormProjectInfo = {
  name: string;
  contractorName: string;
  clientName: string;
  preferredPaymentMethodLabel: string | null;
  displayCurrency: DisplayCurrency;
  /** M26 — gates the Converted Total field (DUAL only). */
  currencyMode: ProjectCurrencyMode;
  /** M26 — the invoice's actual resolved currency: always USD for DUAL, `displayCurrency` for SINGLE. */
  currency: string;
  invoiceNumberFormat: string;
  /** M19.2b — drives the create form's live due-date recompute only; unused in edit mode. */
  invoicePeriodType: InvoicePeriodType | null;
  /** M35 — gates the "Add Referral Credit" button on LineItemsEditor. */
  referralCreditEnabled: boolean;
  /** M35 — project.referralCreditLabel already resolved against its default. */
  referralCreditDefaultLabel: string;
};

/**
 * Docs/product_spec.md Workflow 4 — contractor, client, preferred payment
 * method, and invoice-number format are inherited from the project and never
 * re-entered here; this panel is read-only, sourced from live project data
 * (not the invoice's own snapshot, which only exists once a draft is saved).
 * Redesign v3 (ui_redesign_handoff_v3 screenshots/16) — a compact single-row
 * context bar instead of a full facts card; "Change project" only makes
 * sense in create mode (an existing draft's project is fixed).
 */
function ProjectContextBar({
  project,
  invoiceNumber,
  showChangeProjectLink,
}: {
  project: InvoiceFormProjectInfo;
  invoiceNumber: string;
  showChangeProjectLink: boolean;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-light bg-brand-light/20 px-4 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light font-mono text-[11px] font-bold text-brand">
          {project.name.slice(0, 2).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-bold text-foreground">
            {project.name}
          </p>
          <p className="truncate text-[11px] text-muted-foreground">
            {project.clientName}
          </p>
        </div>
      </div>
      <dl className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[11px]">
        <div>
          <dt className="font-bold tracking-wide text-muted-foreground uppercase">
            Currency
          </dt>
          <dd className="mt-0.5 font-mono text-foreground">
            {project.currency}
            {project.currencyMode === "DUAL"
              ? ` (+ ${project.displayCurrency})`
              : ""}
          </dd>
        </div>
        <div>
          <dt className="font-bold tracking-wide text-muted-foreground uppercase">
            Payment method
          </dt>
          <dd className="mt-0.5 text-foreground">
            {project.preferredPaymentMethodLabel ?? (
              <span className="font-semibold text-[var(--alert-warning-text)]">
                None set
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="font-bold tracking-wide text-muted-foreground uppercase">
            Number
          </dt>
          <dd className="mt-0.5 font-mono text-foreground">
            {invoiceNumber || "—"}
          </dd>
        </div>
      </dl>
      {showChangeProjectLink ? (
        <Link
          href="/invoices/new"
          className="text-[11px] font-bold text-brand hover:underline"
        >
          Change
        </Link>
      ) : null}
    </div>
  );
}

/** Redesign v3 — purely visual grouping of the existing form fields into numbered sections; no field/validation changes. */
function FormSectionHeader({
  number,
  title,
  subtitle,
  action,
}: {
  number: number;
  title: string;
  subtitle: string;
  action?: ReactNode;
}) {
  return (
    <div className="mt-6 mb-3 flex items-center justify-between border-t border-muted pt-5 first:mt-0 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-2.5">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-light text-[11px] font-bold text-brand">
          {number}
        </span>
        <div>
          <p className="text-[12px] font-bold text-foreground">{title}</p>
          <p className="text-[10px] text-muted-foreground">{subtitle}</p>
        </div>
      </div>
      {action}
    </div>
  );
}

export function InvoiceForm({
  mode,
  projectId,
  invoiceId,
  project,
  defaultValues,
  aiConfigured,
  autofillData,
  invoiceNumberConflict,
  returnTo,
}: {
  mode: "create" | "edit";
  projectId: string;
  invoiceId?: string;
  project: InvoiceFormProjectInfo;
  defaultValues?: Partial<InvoiceInput>;
  /** §19 — whether an AI provider is configured; gates the "Improve" buttons beside the text fields (never shown otherwise). */
  aiConfigured: boolean;
  /** M18 (Autofill) — the project's most recent invoice's items/notes, pre-fetched server-side; create mode only, null when the project has no prior invoice. */
  autofillData?: InvoiceAutofillData | null;
  /**
   * Set when the project's last SENT/PAID invoice number doesn't
   * structurally fit the project's current `invoiceNumberFormat` (format
   * changed, or that invoice was numbered by hand) — the suggested number
   * pre-filled below couldn't continue its sequence as a result. Create
   * mode only; `invoiceService.previewNextInvoiceNumber` computes it.
   */
  invoiceNumberConflict?: string | null;
  /** Carried through to the Cancel link and the post-save redirect so the eventual "Back" from the invoice preview still resolves to wherever the user actually came from (`src/lib/backNavigation.ts`). Populated for both modes — every entry point into create mode now forwards its own current page as `returnTo` too. */
  returnTo?: string;
}) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const {
    register,
    control,
    handleSubmit,
    reset,
    getValues,
    setValue,
    watch,
    formState: { errors },
  } = useForm<InvoiceInput>({
    resolver: zodResolver(invoiceSchema),
    defaultValues: {
      invoiceNumber: "",
      issueDate: "",
      dueDate: "",
      periodStart: "",
      periodEnd: "",
      convertedTotal: "",
      itemsNote: "",
      bottomNote: "",
      items: [
        {
          description: "",
          isFlatAmount: false,
          isReferralCredit: false,
          quantity: "1",
          unitPrice: "0",
          amount: "",
          durationText: "",
        },
      ],
      ...defaultValues,
    },
  });

  /**
   * M19.2b — create-form only (edit mode leaves an
   * existing draft's dueDate untouched, since there's no way to tell whether
   * a loaded value was auto-computed or deliberately hand-set). Tracks the
   * last auto-computed value so any divergence (typed by hand) permanently
   * opts this form session out of
   * further auto-recompute, mirroring PaymentMethodForm's type-template-swap
   * ref (`previousTypeRef`).
   */
  const lastAutoDueDateRef = useRef<string | undefined>(getValues("dueDate"));
  const issueDate = watch("issueDate");
  const periodStart = watch("periodStart");
  const periodEnd = watch("periodEnd");
  /** The standard period sentence for the current dates; null until both are set. */
  const periodLine = buildPeriodLineFromInputs(periodStart, periodEnd);

  useEffect(() => {
    if (mode !== "create" || !project.invoicePeriodType || !issueDate) return;
    const currentDueDate = getValues("dueDate");
    if (
      lastAutoDueDateRef.current !== undefined &&
      currentDueDate !== lastAutoDueDateRef.current
    ) {
      return;
    }
    const computed = computeDueDate(issueDate, project.invoicePeriodType);
    lastAutoDueDateRef.current = computed;
    setValue("dueDate", computed, { shouldValidate: true });
  }, [issueDate, mode, project.invoicePeriodType, getValues, setValue]);

  /**
   * Create-form only: the suggested number was computed server-side for
   * today's date. If the admin changes the issue date before touching the
   * number, recompute it for that date — date tokens and a month/year-scoped
   * `{number}` both depend on it. Same "until manually overridden" shape as
   * the due-date effect above; the first run (mount) is skipped since the
   * page already previewed for the initial date, and a response that lands
   * after the date changed again is dropped via the request counter.
   */
  const lastAutoInvoiceNumberRef = useRef<string | undefined>(
    getValues("invoiceNumber"),
  );
  const numberPreviewRunsRef = useRef(0);
  const [numberConflict, setNumberConflict] = useState<string | null>(
    invoiceNumberConflict ?? null,
  );

  useEffect(() => {
    if (mode !== "create" || !issueDate) return;
    const run = ++numberPreviewRunsRef.current;
    if (run === 1) return;
    if (getValues("invoiceNumber") !== lastAutoInvoiceNumberRef.current) return;
    void previewInvoiceNumberAction(projectId, issueDate).then((result) => {
      if (run !== numberPreviewRunsRef.current || !result.success) return;
      if (getValues("invoiceNumber") !== lastAutoInvoiceNumberRef.current)
        return;
      lastAutoInvoiceNumberRef.current = result.data.suggested;
      setValue("invoiceNumber", result.data.suggested, {
        shouldValidate: true,
      });
      setNumberConflict(result.data.conflictingLastInvoiceNumber);
    });
  }, [issueDate, mode, projectId, getValues, setValue]);

  /**
   * M39 — create-form only, same "recompute until manually overridden"
   * shape as the due-date effect above, but independent of it: `periodEnd`
   * defaults to today's issueDate regardless of whether the project has an
   * `invoicePeriodType` set (most real projects don't, see
   * feedback_backlog.md's M39 section) — chained off invoice history via
   * `periodStart`'s one-time server-computed default instead.
   */
  const lastAutoPeriodEndRef = useRef<string | undefined>(
    getValues("periodEnd"),
  );

  useEffect(() => {
    if (mode !== "create" || !issueDate) return;
    const currentPeriodEnd = getValues("periodEnd");
    if (
      lastAutoPeriodEndRef.current !== undefined &&
      currentPeriodEnd !== lastAutoPeriodEndRef.current
    ) {
      return;
    }
    lastAutoPeriodEndRef.current = issueDate;
    setValue("periodEnd", issueDate, { shouldValidate: true });
  }, [issueDate, mode, getValues, setValue]);

  const [autofillPending, setAutofillPending] = useState(false);

  /**
   * §19 / ui_design_guide §14 — "Improve" rewrites one text field in place
   * and flashes it for a moment so the change is visible; the toast offers
   * Undo with the original text. `null` clears the flash.
   */
  const [improvedField, setImprovedField] = useState<string | null>(null);
  function applyImprovedText(
    name: "itemsNote" | "bottomNote" | `items.${number}.description`,
    text: string,
  ) {
    setValue(name, text, { shouldValidate: true, shouldDirty: true });
    setImprovedField(name);
    window.setTimeout(() => setImprovedField(null), 1500);
  }
  /**
   * Both invoice notes can arrive pre-filled (Autofill carries them over
   * from the previous invoice), so each gets a one-click "Clear" beside
   * "Improve" whenever it holds text — keeping or dropping a carried-over
   * note is always one click, not a select-all-and-delete.
   */
  const itemsNoteValue = watch("itemsNote");
  const bottomNoteValue = watch("bottomNote");

  /**
   * The billing period lives in the items note as ordinary text
   * (Docs/implementation_decisions.md §26). "Add period" puts the standard
   * sentence on the note's first line; the refresh button moves the dates
   * already in the note to the current period, only when clicked. The
   * period the note was last written for is tracked so a hint can point at
   * the refresh button after the dates change.
   */
  const periodKey = `${periodStart ?? ""}|${periodEnd ?? ""}`;
  const [notePeriodKey, setNotePeriodKey] = useState(periodKey);
  const [noteRefreshPending, setNoteRefreshPending] = useState(false);
  const itemsNoteText = itemsNoteValue?.trim() ?? "";
  const noteLooksStale =
    periodLine !== null &&
    itemsNoteText.length > 0 &&
    ((hasStandardPeriodLine(itemsNoteText) &&
      !itemsNoteText.includes(periodLine)) ||
      (periodKey !== notePeriodKey && mentionsDates(itemsNoteText)));

  function writeItemsNote(text: string, flash: boolean) {
    setValue("itemsNote", text, { shouldValidate: true, shouldDirty: true });
    setNotePeriodKey(periodKey);
    if (flash) {
      setImprovedField("itemsNote");
      window.setTimeout(() => setImprovedField(null), 1500);
    }
  }

  function addPeriodToNote() {
    if (!periodLine) return;
    const original = String(getValues("itemsNote") ?? "");
    writeItemsNote(insertPeriodLine(original, periodLine), true);
  }

  async function refreshNoteDates() {
    const start = getValues("periodStart");
    const end = getValues("periodEnd");
    const line = buildPeriodLineFromInputs(start, end);
    const original = String(getValues("itemsNote") ?? "").trim();
    if (!line || !start || !end || !original) return;

    const undo = {
      label: "Undo",
      onClick: () => writeItemsNote(original, true),
    };
    // The standard sentence is fixed exactly, without AI.
    const fixed = replaceStandardPeriodLines(original, line);
    // Only the standard sentence carries dates: no AI call needed.
    const otherDates = mentionsDates(replaceStandardPeriodLines(fixed, ""));
    if (!aiConfigured || !otherDates) {
      if (fixed === original) {
        if (otherDates) {
          toast.info(
            "No AI provider is connected, so only the standard period sentence can be updated. Edit these dates by hand.",
          );
        } else {
          toast.info("The note's dates already match the period.");
          setNotePeriodKey(periodKey);
        }
        return;
      }
      writeItemsNote(fixed, true);
      toast.success(
        otherDates
          ? "The period sentence was updated; edit the note's other dates by hand."
          : "Dates updated to match the period.",
        { action: undo },
      );
      return;
    }

    setNoteRefreshPending(true);
    try {
      const result = await updateNoteDatesAction(fixed, start, end);
      // Typed into the note while the request ran: keep what they typed.
      if (String(getValues("itemsNote") ?? "").trim() !== original) return;
      const next = result.success ? result.data.text : fixed;
      if (!result.success && fixed === original) {
        toast.error(result.error);
        return;
      }
      if (next === original) {
        toast.info("The note's dates already match the period.");
        setNotePeriodKey(periodKey);
        return;
      }
      writeItemsNote(next, true);
      toast.success(
        result.success
          ? "Dates updated to match the period — review before saving."
          : "The period sentence was updated; other dates in the note were left as written.",
        { action: undo },
      );
    } finally {
      setNoteRefreshPending(false);
    }
  }

  function itemsNotePeriodActions() {
    const add =
      periodLine && !hasStandardPeriodLine(itemsNoteText) ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-5 px-1.5 text-[10px] font-semibold normal-case tracking-normal text-muted-foreground"
          onClick={addPeriodToNote}
          title={`Adds “${periodLine}” as the note's first line`}
          aria-label="Add the billing period to the items note"
        >
          <CalendarPlus className="h-3 w-3" />
          Add period
        </Button>
      ) : null;
    const refresh =
      periodLine && itemsNoteText ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-5 w-5 px-0 text-muted-foreground"
          disabled={noteRefreshPending}
          onClick={() => void refreshNoteDates()}
          title="Update the dates in this note to match the period"
          aria-label="Update the dates in the items note to match the period"
        >
          <RefreshCw
            className={`h-3 w-3 ${noteRefreshPending ? "animate-spin" : ""}`}
          />
        </Button>
      ) : null;
    return (
      <>
        {add}
        {refresh}
      </>
    );
  }
  function noteLabelActions(
    field: "itemsNote" | "bottomNote",
    value: string | undefined,
  ) {
    const improve = improveButton(field, field);
    const periodActions =
      field === "itemsNote" ? itemsNotePeriodActions() : null;
    const clear = value?.trim() ? (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="h-5 px-1.5 text-[10px] font-semibold normal-case tracking-normal text-muted-foreground"
        onClick={() =>
          setValue(field, "", { shouldValidate: true, shouldDirty: true })
        }
        aria-label={
          field === "itemsNote" ? "Clear the items note" : "Clear the note"
        }
      >
        <X className="h-3 w-3" />
        Clear
      </Button>
    ) : null;
    if (!improve && !clear && !periodActions) return null;
    return (
      <span className="inline-flex items-center gap-1">
        {periodActions}
        {improve}
        {clear}
      </span>
    );
  }
  function improveButton(
    field: ImproveTextField,
    name: "itemsNote" | "bottomNote" | `items.${number}.description`,
  ) {
    if (!aiConfigured) return null;
    return (
      <ImproveTextButton
        field={field}
        getText={() => String(getValues(name) ?? "")}
        onApply={(text) => applyImprovedText(name, text)}
      />
    );
  }

  /**
   * M18 (Autofill) — items/notes only; invoiceNumber/dates/convertedTotal
   * are left exactly as they are. Items and the bottom note are copied
   * verbatim. The items note is carried over too, but when it mentions
   * dates they belong to the previous invoice's period, so with an AI
   * provider configured and both period dates set the note goes through
   * `updateNoteDatesAction` first; any failure falls back to the verbatim
   * copy (Docs/implementation_decisions.md §19, §26).
   */
  async function handleAutofill() {
    if (!autofillData) return;
    setAutofillPending(true);
    try {
      let itemsNote = autofillData.itemsNote;
      let datesUpdated = false;
      const start = getValues("periodStart");
      const end = getValues("periodEnd");
      const line = buildPeriodLineFromInputs(start, end);
      if (line && itemsNote.trim()) {
        const fixed = replaceStandardPeriodLines(itemsNote.trim(), line);
        datesUpdated = fixed !== itemsNote.trim();
        itemsNote = fixed;
      }
      if (aiConfigured && itemsNote.trim() && start && end) {
        const result = await updateNoteDatesAction(itemsNote, start, end);
        if (result.success) {
          datesUpdated ||= result.data.text !== itemsNote.trim();
          itemsNote = result.data.text;
        }
      }

      reset({
        ...getValues(),
        items: autofillData.items,
        itemsNote,
        bottomNote: autofillData.bottomNote,
      });
      if (datesUpdated) setNotePeriodKey(`${start ?? ""}|${end ?? ""}`);
      toast.success(
        datesUpdated
          ? "Filled in from the last invoice — the note's dates now match this invoice's period. Review before saving."
          : "Filled in from the last invoice — review before saving.",
      );
    } finally {
      setAutofillPending(false);
    }
  }

  const onSubmit = handleSubmit(async (values) => {
    setIsSubmitting(true);
    try {
      const result =
        mode === "create"
          ? await createInvoiceDraftAction(projectId, values)
          : await updateInvoiceDraftAction(invoiceId!, values);

      if (!result.success) {
        toast.error(result.error);
        return;
      }

      toast.success(mode === "create" ? "Invoice created" : "Invoice updated");
      router.push(
        withReturnTo(`/invoices/${result.data.id}?tab=preview`, returnTo),
      );
      router.refresh();
    } finally {
      setIsSubmitting(false);
    }
  });

  /**
   * Create mode cancels to wherever the create page's own `returnTo` points
   * (falling back to the project directly if the entry point didn't supply
   * one). Edit mode cancels back to this same invoice's read-only preview —
   * re-fetches from the server, discarding any unsaved changes — carrying
   * `returnTo` through so the eventual "Back" link still resolves correctly.
   */
  const cancelHref =
    mode === "create"
      ? resolveBackTarget(returnTo, {
          href: `/projects/${projectId}`,
          label: "",
        }).href
      : withReturnTo(`/invoices/${invoiceId}`, returnTo);

  return (
    <>
      <ProjectContextBar
        project={project}
        invoiceNumber={watch("invoiceNumber")}
        showChangeProjectLink={mode === "create"}
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardContent className="pt-6">
            <form onSubmit={onSubmit} noValidate>
              <FormSectionHeader
                number={1}
                title="Invoice details"
                subtitle="Number and payment dates"
                action={
                  mode === "create" && autofillData ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => void handleAutofill()}
                      disabled={autofillPending}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {autofillPending ? "Filling in…" : "Use Last Invoice"}
                    </Button>
                  ) : undefined
                }
              />
              <FormField
                label="Invoice Number"
                htmlFor="invoiceNumber"
                required
                error={errors.invoiceNumber?.message}
              >
                <Input
                  id="invoiceNumber"
                  className="font-mono"
                  {...register("invoiceNumber")}
                />
                {mode === "create" ? (
                  <p className="text-[11px] text-muted-foreground">
                    Suggested automatically from the project&rsquo;s format —
                    freely editable, so you can continue a sequence from outside
                    this app.
                  </p>
                ) : null}
                {mode === "create" && numberConflict ? (
                  <p className="text-[11px] font-semibold text-[var(--alert-warning-text)]">
                    Doesn&rsquo;t continue last invoice{" "}
                    <span className="font-mono">{numberConflict}</span> — it
                    matches none of this project&rsquo;s formats.
                  </p>
                ) : null}
              </FormField>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  label="Issue Date"
                  htmlFor="issueDate"
                  required
                  error={errors.issueDate?.message}
                >
                  <Input
                    id="issueDate"
                    type="date"
                    {...register("issueDate")}
                  />
                </FormField>
                <FormField
                  label="Due Date"
                  htmlFor="dueDate"
                  required
                  error={errors.dueDate?.message}
                >
                  <Input id="dueDate" type="date" {...register("dueDate")} />
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  label="Period Start"
                  htmlFor="periodStart"
                  error={errors.periodStart?.message}
                >
                  <Input
                    id="periodStart"
                    type="date"
                    {...register("periodStart")}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Optional — the billing period this invoice covers, not when
                    it&rsquo;s due. To print it, use &ldquo;Add period&rdquo; on
                    the Items Note.
                  </p>
                </FormField>
                <FormField
                  label="Period End"
                  htmlFor="periodEnd"
                  error={errors.periodEnd?.message}
                >
                  <Input
                    id="periodEnd"
                    type="date"
                    {...register("periodEnd")}
                  />
                </FormField>
              </div>

              {project.currencyMode === "DUAL" ? (
                <FormField
                  label={`Converted Total (${project.displayCurrency})`}
                  htmlFor="convertedTotal"
                  error={errors.convertedTotal?.message}
                >
                  <Input
                    id="convertedTotal"
                    inputMode="decimal"
                    placeholder="Manually entered — no automatic exchange-rate lookup"
                    {...register("convertedTotal")}
                  />
                </FormField>
              ) : null}

              <FormSectionHeader
                number={2}
                title="Line items"
                subtitle="Services, hours and rates"
              />
              <LineItemsEditor
                control={control}
                register={register}
                errors={errors}
                currency={project.currency}
                referralCreditEnabled={project.referralCreditEnabled}
                referralCreditDefaultLabel={project.referralCreditDefaultLabel}
                descriptionLabelSuffix={(index) =>
                  improveButton("itemDescription", `items.${index}.description`)
                }
                highlightedItemIndex={
                  improvedField?.startsWith("items.")
                    ? Number(improvedField.split(".")[1])
                    : null
                }
              />

              <FormSectionHeader
                number={3}
                title="Notes"
                subtitle="Optional information shown on the invoice"
              />
              <FormField
                label="Items Note"
                htmlFor="itemsNote"
                error={errors.itemsNote?.message}
                labelSuffix={noteLabelActions("itemsNote", itemsNoteValue)}
                highlighted={improvedField === "itemsNote"}
              >
                <Textarea
                  id="itemsNote"
                  rows={2}
                  placeholder="Optional — describes the line items as a whole, shown italicized below them. Each line prints as its own line."
                  {...register("itemsNote")}
                />
                {noteLooksStale ? (
                  <p className="text-[11px] text-muted-foreground">
                    The period dates changed — use{" "}
                    <RefreshCw className="inline h-3 w-3 align-[-2px]" /> to
                    update the dates in this note.
                  </p>
                ) : null}
              </FormField>

              <FormField
                label="Note"
                htmlFor="bottomNote"
                error={errors.bottomNote?.message}
                labelSuffix={noteLabelActions("bottomNote", bottomNoteValue)}
                highlighted={improvedField === "bottomNote"}
              >
                <Textarea
                  id="bottomNote"
                  rows={2}
                  placeholder="Optional — a separate note shown near the bottom of the document"
                  {...register("bottomNote")}
                />
              </FormField>

              <div className="mt-2 flex items-center gap-3">
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting
                    ? "Saving…"
                    : mode === "create"
                      ? "Create Invoice"
                      : "Save and Update"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSubmitting}
                  nativeButton={false}
                  render={<Link href={cancelHref} />}
                >
                  Cancel
                </Button>
              </div>
              {mode === "create" ? (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Saved as a draft immediately — edit freely until it&rsquo;s
                  marked Sent.
                </p>
              ) : null}
            </form>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
