"use client";

import { ArchiveIcon, DownloadIcon, InboxIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { type Column, DataTable, useSelection } from "@/components/data-table/data-table";
import { DatePicker } from "@/components/date-picker";
import { labelIdOf } from "@/components/form-field";
import { LoadingTrack } from "@/components/loading-track";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import {
  BottomSheet,
  BottomSheetAction,
  BottomSheetActions,
  BottomSheetCancel,
  BottomSheetContent,
  BottomSheetTitle,
  BottomSheetTrigger,
} from "@/components/ui/bottom-sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CodeSlots } from "@/components/ui/code-slots";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint, TooltipProvider } from "@/components/ui/tooltip";
import { useFormatter } from "@/hooks/use-formatter";

const STATUSES = ["draft", "published", "archived"] as const;
type Status = (typeof STATUSES)[number];
const STATUS_KEY = {
  draft: "statusDraft",
  published: "statusPublished",
  archived: "statusArchived",
} as const;

interface Entry {
  id: string;
  title: string;
  status: Status;
  owner: string;
  team: string;
  region: string;
  reference: string;
  amount: number;
}

const ENTRIES: readonly Entry[] = [
  {
    id: "e1",
    title: "Quarterly report",
    status: "published",
    owner: "Ada Lovelace",
    team: "Finance",
    region: "Geneva",
    reference: "RPT-2026-0412",
    amount: 12840,
  },
  {
    id: "e2",
    title: "Onboarding guide",
    status: "draft",
    owner: "Grace Hopper",
    team: "People",
    region: "Lyon",
    reference: "DOC-2026-0087",
    amount: 920,
  },
  {
    id: "e3",
    title: "Pricing review",
    status: "archived",
    owner: "Alan Turing",
    team: "Sales",
    region: "Zurich",
    reference: "REV-2026-0233",
    amount: 4310,
  },
];

/**
 * The data table in its states: a sort, a column filter, a selection with
 * its bulk bar, a row's menu, and wide enough to scroll under a pinned
 * column; its view kept under the id `kit`.
 */
function KitTable() {
  const t = useTranslations("kit");
  const format = useFormatter();
  const [ascending, setAscending] = useState(false);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const rows = ENTRIES.filter((entry) => !status || entry.status === status).toSorted((a, b) =>
    ascending ? a.amount - b.amount : b.amount - a.amount,
  );
  const selection = useSelection(rows.map((row) => row.id));
  const columns: [Column<Entry>, ...Column<Entry>[]] = [
    { id: "title", header: t("table.title"), cell: (row) => row.title },
    {
      id: "status",
      header: t("table.status"),
      cell: (row) => <Badge variant="secondary">{t(`menu.${STATUS_KEY[row.status]}`)}</Badge>,
      filter: {
        options: STATUSES.map((value) => ({ value, label: t(`menu.${STATUS_KEY[value]}`) })),
        value: status,
        onChange: setStatus,
      },
    },
    { id: "owner", header: t("table.owner"), cell: (row) => row.owner },
    { id: "team", header: t("table.team"), cell: (row) => row.team },
    { id: "region", header: t("table.region"), cell: (row) => row.region },
    { id: "reference", header: t("table.reference"), cell: (row) => row.reference },
    {
      id: "amount",
      header: t("table.amount"),
      numeric: true,
      cell: (row) => format.number(row.amount),
      sort: {
        direction: ascending ? "ascending" : "descending",
        onSort: (to) => setAscending(to ? to === "ascending" : !ascending),
      },
    },
  ];
  return (
    <DataTable
      id="kit"
      inCard
      label={t("table.label")}
      rows={rows}
      rowKey={(row) => row.id}
      rowName={(row) => row.title}
      columns={columns}
      selection={selection}
      bulkActions={
        <Button variant="secondary" size="sm">
          <ArchiveIcon /> {t("table.archive")}
        </Button>
      }
      actions={() => [{ label: t("table.rename"), onSelect: () => {} }]}
    />
  );
}

/** A section of the catalogue: its title, and what it shows on the page's grid. */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-(--spacing-form)">
      <h2 id={id} className="type-title">
        {title}
      </h2>
      <div className="flex flex-col gap-(--spacing-card) rounded-surface bg-card p-(--spacing-card)">
        {children}
      </div>
    </section>
  );
}

/** A row of one component's states, wrapping on a phone. */
function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-(--spacing-stack)">{children}</div>;
}

/**
 * The kit page's catalogue: every
 * primitive in each of its states, on the page and on a card, so the
 * end-to-end audit reads each pair in both schemes and every preset, and a
 * person reviews them in one place. Its popups open from their triggers.
 */
export function KitCatalogue() {
  const t = useTranslations("kit");
  const [status, setStatus] = useState<Status>("published");
  const [due, setDue] = useState("2026-12-11");
  const [code, setCode] = useState("");

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-(--spacing-section)">
        <Section id="kit-buttons" title={t("sections.buttons")}>
          <Row>
            <Button>{t("button.primary")}</Button>
            <Button variant="secondary">{t("button.secondary")}</Button>
            <Button variant="ghost">{t("button.ghost")}</Button>
            <Button variant="destructive">{t("button.destructive")}</Button>
            <Button variant="link">{t("button.link")}</Button>
          </Row>
          <Row>
            <Button pending>{t("button.pending")}</Button>
            <Button disabled>{t("button.disabled")}</Button>
            <Button size="sm">{t("button.primary")}</Button>
            <Button size="lg">{t("button.primary")}</Button>
            <Hint label={t("button.icon")}>
              <Button size="icon">
                <PlusIcon />
              </Button>
            </Hint>
            <Hint label={t("button.icon")}>
              <Button size="icon-sm" variant="ghost">
                <PlusIcon />
              </Button>
            </Hint>
          </Row>
        </Section>

        <Section id="kit-fields" title={t("sections.fields")}>
          <div className="grid gap-(--spacing-form) md:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="kit-name">{t("field.name")}</FieldLabel>
              <Input
                id="kit-name"
                placeholder={t("field.namePlaceholder")}
                aria-describedby="kit-name-hint"
              />
              <FieldDescription id="kit-name-hint">{t("field.nameHint")}</FieldDescription>
            </Field>
            <Field data-invalid>
              <FieldLabel htmlFor="kit-email">{t("field.email")}</FieldLabel>
              <Input
                id="kit-email"
                type="email"
                defaultValue="ada@"
                aria-invalid
                aria-describedby="kit-email-error"
              />
              <FieldError id="kit-email-error">{t("field.emailError")}</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor="kit-notes">{t("field.notes")}</FieldLabel>
              <Textarea id="kit-notes" />
            </Field>
            <Field>
              <FieldLabel htmlFor="kit-id">{t("field.readOnly")}</FieldLabel>
              <Input id="kit-id" readOnly defaultValue="itm_8f2k1" />
            </Field>
            <Field>
              <FieldLabel htmlFor="kit-due" id={labelIdOf("kit-due")}>
                {t("field.date")}
              </FieldLabel>
              <DatePicker
                control={{ id: "kit-due", "aria-invalid": false, ref: () => {} }}
                value={due}
                onChange={setDue}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="kit-code">{t("field.code")}</FieldLabel>
              <CodeSlots id="kit-code" length={6} value={code} onChange={setCode} />
            </Field>
          </div>
        </Section>

        <Section id="kit-table" title={t("sections.table")}>
          <KitTable />
        </Section>

        <Section id="kit-choices" title={t("sections.choices")}>
          <Row>
            <Label className="gap-2">
              <Checkbox defaultChecked /> {t("choice.notify")}
            </Label>
            <Label className="gap-2">
              <Checkbox checked="indeterminate" /> {t("choice.all")}
            </Label>
            <Label className="gap-2">
              <Checkbox disabled /> {t("choice.weekly")}
            </Label>
            <Label className="gap-2">
              <Switch defaultChecked /> {t("choice.notify")}
            </Label>
            <Label className="gap-2">
              <Switch disabled /> {t("choice.weekly")}
            </Label>
          </Row>
          <RadioGroup
            aria-label={t("choice.plan")}
            defaultValue="team"
            className="flex flex-wrap gap-(--spacing-form)"
          >
            {(["free", "team", "enterprise"] as const).map((plan) => (
              <Label key={plan} className="gap-2">
                <RadioGroupItem value={plan} disabled={plan === "enterprise"} />{" "}
                {t(`choice.${plan}`)}
              </Label>
            ))}
          </RadioGroup>
          <Row>
            <ToggleGroup
              type="single"
              variant="outline"
              defaultValue="list"
              aria-label={t("choice.view")}
            >
              <ToggleGroupItem value="list">{t("choice.list")}</ToggleGroupItem>
              <ToggleGroupItem value="grid">{t("choice.grid")}</ToggleGroupItem>
            </ToggleGroup>
            <Toggle variant="outline">{t("choice.compact")}</Toggle>
          </Row>
        </Section>

        <Section id="kit-menus" title={t("sections.menus")}>
          <div className="grid gap-(--spacing-form) md:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="kit-status">{t("menu.status")}</FieldLabel>
              <Select value={status} onValueChange={(value) => setStatus(value as Status)}>
                <SelectTrigger id="kit-status" className="w-full" data-kit="select">
                  <SelectValue>{t(`menu.${STATUS_KEY[status]}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`menu.${STATUS_KEY[value]}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Row>
            <DropdownMenu>
              <DropdownMenuTrigger className={buttonVariants({ variant: "secondary" })}>
                {t("menu.actions")}
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuGroup>
                  <DropdownMenuItem>{t("menu.rename")}</DropdownMenuItem>
                  <DropdownMenuItem>{t("menu.duplicate")}</DropdownMenuItem>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>{t("menu.move")}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem>{t("tabs.general")}</DropdownMenuItem>
                      <DropdownMenuItem>{t("tabs.billing")}</DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </DropdownMenuGroup>
                <DropdownMenuGroup>
                  <DropdownMenuItem>
                    <ArchiveIcon /> {t("menu.archive")}
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive">{t("menu.delete")}</DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Hint label={t("menu.tooltip")} shortcut="⌘E">
              <Button variant="ghost" size="icon">
                <DownloadIcon />
              </Button>
            </Hint>
            <Popover>
              <PopoverTrigger className={buttonVariants({ variant: "secondary" })}>
                {t("menu.popover")}
              </PopoverTrigger>
              <PopoverContent aria-label={t("menu.popover")}>
                <Label className="gap-2">
                  <Checkbox defaultChecked /> {t("menu.statusPublished")}
                </Label>
                <Label className="gap-2">
                  <Checkbox /> {t("menu.statusDraft")}
                </Label>
              </PopoverContent>
            </Popover>
          </Row>
          <Tabs defaultValue="general">
            <TabsList aria-label={t("tabs.label")}>
              <TabsTrigger value="general">{t("tabs.general")}</TabsTrigger>
              <TabsTrigger value="members">{t("tabs.members")}</TabsTrigger>
              <TabsTrigger value="billing">{t("tabs.billing")}</TabsTrigger>
            </TabsList>
            <TabsContent value="general" className="type-body text-muted-foreground">
              {t("tabs.generalPanel")}
            </TabsContent>
            <TabsContent value="members" className="type-body text-muted-foreground">
              {t("tabs.membersPanel")}
            </TabsContent>
            <TabsContent value="billing" className="type-body text-muted-foreground">
              {t("tabs.billingPanel")}
            </TabsContent>
          </Tabs>
        </Section>

        <Section id="kit-overlays" title={t("sections.overlays")}>
          <Row>
            <Dialog>
              <DialogTrigger className={buttonVariants({ variant: "secondary" })}>
                {t("overlay.dialog")}
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t("overlay.dialogTitle")}</DialogTitle>
                  <DialogDescription>{t("overlay.dialogDescription")}</DialogDescription>
                </DialogHeader>
                <Field>
                  <FieldLabel htmlFor="kit-dialog-name">{t("field.name")}</FieldLabel>
                  <Input id="kit-dialog-name" defaultValue={t("field.namePlaceholder")} />
                </Field>
                <DialogFooter showCloseButton>
                  <Button>{t("button.primary")}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <AlertDialog>
              <AlertDialogTrigger className={buttonVariants({ variant: "destructive" })}>
                {t("overlay.alert")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("overlay.alertTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>{t("overlay.alertDescription")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("button.secondary")}</AlertDialogCancel>
                  <AlertDialogAction variant="destructive">
                    {t("button.destructive")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Sheet>
              <SheetTrigger className={buttonVariants({ variant: "secondary" })}>
                {t("overlay.sheet")}
              </SheetTrigger>
              <SheetContent>
                <SheetHeader>
                  <SheetTitle>{t("overlay.sheetTitle")}</SheetTitle>
                  <SheetDescription>{t("overlay.dialogDescription")}</SheetDescription>
                </SheetHeader>
              </SheetContent>
            </Sheet>
            <BottomSheet>
              <BottomSheetTrigger className={buttonVariants({ variant: "secondary" })}>
                {t("overlay.actionSheet")}
              </BottomSheetTrigger>
              <BottomSheetContent>
                <BottomSheetTitle>{t("overlay.actionSheetTitle")}</BottomSheetTitle>
                <BottomSheetActions>
                  <BottomSheetAction>{t("menu.rename")}</BottomSheetAction>
                  <BottomSheetAction>{t("menu.duplicate")}</BottomSheetAction>
                  <BottomSheetAction destructive>{t("menu.delete")}</BottomSheetAction>
                </BottomSheetActions>
                <BottomSheetCancel>{t("button.secondary")}</BottomSheetCancel>
              </BottomSheetContent>
            </BottomSheet>
          </Row>
        </Section>

        <Section id="kit-feedback" title={t("sections.feedback")}>
          <Row>
            <Button variant="secondary" onClick={() => toast.success(t("feedback.toastText"))}>
              {t("feedback.toast")}
            </Button>
            <Badge>{t("feedback.badge")}</Badge>
            <Badge variant="secondary">{t("menu.statusDraft")}</Badge>
          </Row>
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertTitle>{t("feedback.alertTitle")}</AlertTitle>
            <AlertDescription>{t("feedback.alertDescription")}</AlertDescription>
          </Alert>
          <div className="flex flex-col gap-(--spacing-stack)">
            <Skeleton label={t("feedback.loading")} className="h-10 w-full" />
            <Skeleton decorative className="h-10 w-full" />
            <Skeleton decorative className="h-10 w-2/3" />
          </div>
          <LoadingTrack />
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <InboxIcon />
              </EmptyMedia>
              <EmptyTitle>{t("feedback.emptyTitle")}</EmptyTitle>
              <EmptyDescription>{t("feedback.emptyDescription")}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button>
                <PlusIcon /> {t("feedback.emptyAction")}
              </Button>
            </EmptyContent>
          </Empty>
        </Section>
      </div>
    </TooltipProvider>
  );
}
