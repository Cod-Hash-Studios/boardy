"use client";

import type { Locale } from "@app/types";
import { isCalendarDay } from "@app/types";
import { dayIn, dayStartIn } from "@app/utils/calendar";
import { CalendarIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useNow, useTimeZone, useTranslations } from "next-intl";
import { useState } from "react";
import { type PropsBase, TZDate } from "react-day-picker";
import { enUS } from "react-day-picker/locale";
import type { ControlProps } from "@/components/form-field";
import {
  BottomSheet,
  BottomSheetContent,
  BottomSheetTitle,
  BottomSheetTrigger,
} from "@/components/ui/bottom-sheet";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useFormatter } from "@/hooks/use-formatter";
import { useIsPhone } from "@/hooks/use-is-phone";

/** Where the calendar comes from, asked again as a person heads for its button. */
const loadCalendar = () => import("@/components/ui/calendar").then((m) => m.Calendar);

/**
 * The grid, react-day-picker's, loaded on first use: a page with a date
 * field pays for it once the calendar's button is pointed at or focused,
 * which is before it is pressed.
 */
const Calendar = dynamic(loadCalendar, { ssr: false });

/**
 * The APG date picker dialog: a typed field plus a button opening a month grid.
 * The value is ISO `YYYY-MM-DD`, or the raw text when it names no date, so the schema refuses it.
 * Days and today follow the request's time zone and clock, not the device's.
 *
 *   <FormField control={form.control} name="dueOn" label={t("dueOn")}>{(field, props) => (
 *     <DatePicker control={props} value={field.value} onChange={field.onChange} onBlur={field.onBlur} />
 *   )}</FormField>
 */
export function DatePicker({
  control,
  value,
  onChange,
  onBlur,
}: {
  control: ControlProps;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  const t = useTranslations("common");
  const dates = useDates();
  const [open, setOpen] = useState(false);
  const selected = dates.dayOf(value) ?? undefined;

  return (
    <div className="flex gap-(--spacing-field)">
      <DateText control={control} value={value} onChange={onChange} onBlur={onBlur} />
      <CalendarSurface
        open={open}
        onOpenChange={setOpen}
        label={t("ui.pickDate")}
        trigger={selected ? t("date.change", { date: dates.long(selected) }) : t("ui.pickDate")}
      >
        <Calendar
          {...dates.calendar}
          mode="single"
          required
          selected={selected}
          defaultMonth={selected}
          onSelect={(day) => {
            onChange(dates.isoOf(day));
            setOpen(false);
          }}
        />
      </CalendarSurface>
    </div>
  );
}

/**
 * Where the calendar opens from its icon button: a popover beside the field
 * on a computer, its focus in the grid and back on the button once closed; a
 * sheet from the bottom on a phone, a finger's reach, its days a touch
 * target. Both modal, both closed by Escape, both named by `label`.
 */
function CalendarSurface({
  open,
  onOpenChange,
  label,
  trigger,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  /** The icon button's name: what it opens, or the date it would change. */
  trigger: string;
  children: React.ReactNode;
}) {
  const phone = useIsPhone();
  const button = buttonVariants({ variant: "outline", size: "icon" });
  const preload = {
    onPointerEnter: loadCalendar,
    onFocus: loadCalendar,
    onTouchStart: loadCalendar,
  };
  if (phone)
    return (
      <BottomSheet open={open} onOpenChange={onOpenChange}>
        <Hint label={trigger}>
          <BottomSheetTrigger className={button} {...preload}>
            <CalendarIcon />
          </BottomSheetTrigger>
        </Hint>
        <BottomSheetContent aria-describedby={undefined}>
          <BottomSheetTitle className="sr-only">{label}</BottomSheetTitle>
          <div className="flex justify-center">{children}</div>
        </BottomSheetContent>
      </BottomSheet>
    );
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal>
      <Hint label={trigger}>
        <PopoverTrigger className={button} {...preload}>
          <CalendarIcon />
        </PopoverTrigger>
      </Hint>
      <PopoverContent className="w-auto p-0" align="end" aria-label={label}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The field a date is typed in. What is typed stays as typed until the
 * field is left or Enter is pressed: then a date becomes its ISO value,
 * written back in the locale's order, and anything else is handed on as
 * typed. Its format is said with the field's description, not only by a
 * placeholder that typing hides; a phone's numeric keypad has no `/`, so
 * the eight digits alone are a date too.
 */
function DateText({
  control,
  value,
  onChange,
  onBlur,
}: {
  control: ControlProps;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  const t = useTranslations("common.date");
  const dates = useDates();
  const [typed, setTyped] = useState<string | null>(null);
  const day = dates.dayOf(value);
  const hintId = `${control.id}-format`;

  function commit() {
    if (typed === null) return;
    onChange(dates.parse(typed) ?? typed.trim());
    setTyped(null);
  }

  return (
    <>
      <Input
        {...control}
        aria-describedby={[control["aria-describedby"], hintId].filter(Boolean).join(" ")}
        inputMode="numeric"
        autoComplete="off"
        placeholder={t("format")}
        value={typed ?? (day ? dates.numeric(day) : value)}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
        onBlur={() => {
          commit();
          onBlur?.();
        }}
      />
      <span id={hintId} className="sr-only">
        {t("formatHint", { format: t("format") })}
      </span>
    </>
  );
}

/** The grid's language also sets the week's first day: Sunday in English. */
const WEEKS = { en: enUS } satisfies Record<Locale, PropsBase["locale"]>;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

const NUMERIC = { day: "2-digit", month: "2-digit", year: "numeric" } as const;

/** Every date the pickers read or show, in the request's time zone and through the app's formatter. */
function useDates() {
  const t = useTranslations("common.date");
  const format = useFormatter();
  const timeZone = useTimeZone() ?? "UTC";
  const locale = useAppLocale();
  const now = useNow();

  function dayOf(iso: string): TZDate | null {
    return isCalendarDay(iso) ? new TZDate(dayStartIn(iso, timeZone), timeZone) : null;
  }

  function isoOf(day: Date | undefined): string {
    return day ? dayIn(day, timeZone) : "";
  }

  // The order the formatter writes day, month and year, read from a sample date.
  const sample = format.dateTime(new TZDate(2001, 10, 22, timeZone), NUMERIC);
  const at = ["22", "11", "2001"].map((part) => sample.indexOf(part));
  const order = at.map((position) => [...at].sort((a, b) => a - b).indexOf(position));

  /** `22112001` is `22`, `11`, `2001` where the day comes first. */
  function digitsApart(digits: string): string[] {
    const lengths = order.map((_, place) => (order.indexOf(place) === 2 ? 4 : 2));
    const parts: string[] = [];
    let at = 0;
    for (const length of lengths) {
      parts.push(digits.slice(at, at + length));
      at += length;
    }
    return parts;
  }

  /** Reads the locale's order or ISO itself. */
  function parse(text: string): string | null {
    const trimmed = text.trim();
    if (ISO.test(trimmed)) return isCalendarDay(trimmed) ? trimmed : null;
    const parts = /^\d{8}$/.test(trimmed) ? digitsApart(trimmed) : trimmed.split(/\D+/);
    if (parts.length !== 3) return null;
    const [day = "", month = "", year = ""] = order.map((index) => parts[index] ?? "");
    if (year.length !== 4 || !day || !month) return null;
    const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    return isCalendarDay(iso) ? iso : null;
  }

  const monthOf = (month: Date) => format.dateTime(month, { month: "long", year: "numeric" });

  return {
    dayOf,
    isoOf,
    parse,
    numeric: (day: Date) => format.dateTime(day, NUMERIC),
    long: (day: Date) => format.dateTime(day, { dateStyle: "long" }),
    calendar: {
      autoFocus: true,
      timeZone,
      // Today is the request's, as the formatter's, not the device's.
      today: new TZDate(now, timeZone),
      locale: WEEKS[locale],
      formatters: {
        formatCaption: monthOf,
        formatWeekdayName: (day: Date) => format.dateTime(day, { weekday: "short" }),
        formatDay: (day: Date) => format.dateTime(day, { day: "numeric" }),
      },
      labels: {
        labelGrid: monthOf,
        labelWeekday: (day: Date) => format.dateTime(day, { weekday: "long" }),
        labelNext: () => t("nextMonth"),
        labelPrevious: () => t("previousMonth"),
        labelDayButton: (day: Date, modifiers: { today?: boolean; selected?: boolean }) =>
          t("day", {
            date: format.dateTime(day, { dateStyle: "full" }),
            today: modifiers.today ? "yes" : "no",
            selected: modifiers.selected ? "yes" : "no",
          }),
      },
    },
  };
}
