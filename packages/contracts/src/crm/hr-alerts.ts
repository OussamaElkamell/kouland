import { z } from "zod";

// HR notifications: which ones exist, how each reaches people, and their words. The bell, the emails and the texts
// all use the same sentence, so it is written once here rather than in the screens' messages.

export const HR_ALERT_TYPES = [
  "CLOCK_EVENT",
  "LATE_ARRIVAL",
  "MISSED_CLOCK_OUT",
  "LOCATION_FLAG",
  "BREAK_OVERDUE",
  "CORRECTION_REQUEST",
  "CORRECTION_DECIDED",
  "TIMESHEET_SUBMITTED",
  "TIMESHEET_DECIDED",
  "LEAVE_REQUEST",
  "LEAVE_DECIDED",
  "PAYROLL_STATUS",
  "PAYSLIP_READY",
  "REIMBURSEMENT_REQUEST",
  "REIMBURSEMENT_DECIDED",
  "ANNOUNCEMENT",
] as const;
export type HrAlertType = (typeof HR_ALERT_TYPES)[number];
export const isHrAlert = (type: string): type is HrAlertType => (HR_ALERT_TYPES as readonly string[]).includes(type);

/** `app`: the bell. `sms`: only to employees who turned text messages on themselves. */
export const alertChannelsSchema = z.object({ app: z.boolean(), email: z.boolean(), sms: z.boolean() });
export type AlertChannels = z.infer<typeof alertChannelsSchema>;

/** Emailed unless the workspace changes it: things a person must act on or is waiting for. */
const EMAILED_BY_DEFAULT: readonly HrAlertType[] = ["MISSED_CLOCK_OUT", "CORRECTION_DECIDED", "TIMESHEET_DECIDED", "LEAVE_DECIDED", "PAYROLL_STATUS", "PAYSLIP_READY"];
const channels = (type: HrAlertType) => alertChannelsSchema.default({ app: true, email: EMAILED_BY_DEFAULT.includes(type), sms: false });

export const hrAlertSettingsSchema = z.object(
  Object.fromEntries(HR_ALERT_TYPES.map((type) => [type, channels(type)])) as Record<HrAlertType, ReturnType<typeof channels>>,
);
export type HrAlertSettings = z.output<typeof hrAlertSettingsSchema>;

type Locale = "en" | "fr" | "es";

/** `TYPE` or `TYPE_variant` (the notification's `variant`, or `status` for decisions). */
const TEXT: Record<Locale, Record<string, string>> = {
  en: {
    CLOCK_EVENT_CLOCK_IN: "Clock-in recorded at {at}",
    CLOCK_EVENT_MEAL_START: "Start of meal recorded at {at}",
    CLOCK_EVENT_MEAL_END: "Back from meal recorded at {at}",
    CLOCK_EVENT_BREAK_START: "Start of break recorded at {at}",
    CLOCK_EVENT_BREAK_END: "Back from break recorded at {at}",
    CLOCK_EVENT_CLOCK_OUT: "Clock-out recorded at {at}",
    LATE_ARRIVAL_self: "Your shift started at {start} and you have not clocked in on time",
    LATE_ARRIVAL_team: "{who} is late: the shift started at {start}",
    MISSED_CLOCK_OUT_soon: "Your shift ended at {end} and you are still clocked in",
    MISSED_CLOCK_OUT_self: "Your clock-out of {date} is missing: ask for a correction on My HR",
    MISSED_CLOCK_OUT_team: "{who} did not clock out on {date}",
    LOCATION_FLAG: "{who} used the time clock outside the allowed places ({place}, {distance} m away)",
    BREAK_OVERDUE_MEAL_DUE: "Your meal break is due",
    BREAK_OVERDUE_REST_DUE: "Your rest break is due",
    BREAK_OVERDUE_MEAL_LONG: "Your paid meal break is over: the extra time is not paid",
    BREAK_OVERDUE_REST_LONG: "Your paid break is over: the extra time is not paid",
    CORRECTION_REQUEST: "{who} asked to correct their attendance of {date}",
    CORRECTION_DECIDED_APPROVED: "Your attendance correction for {date} was approved",
    CORRECTION_DECIDED_REFUSED: "Your attendance correction for {date} was refused",
    TIMESHEET_SUBMITTED: "{who} sent their timesheet for {period}",
    TIMESHEET_DECIDED_APPROVED: "Your timesheet for {period} was approved",
    TIMESHEET_DECIDED_REOPENED: "Your timesheet for {period} was reopened",
    LEAVE_REQUEST: "{by} asked for time off ({title})",
    LEAVE_DECIDED_APPROVED: "Your time off ({title}) was approved",
    LEAVE_DECIDED_REFUSED: "Your time off ({title}) was refused",
    PAYROLL_STATUS_PREPARED: "{by} prepared the pay run for {period}: it needs approval before it is paid",
    PAYROLL_STATUS_APPROVED: "{by} approved the pay run for {period}",
    PAYROLL_STATUS_RETURNED: "{by} sent the pay run for {period} back to draft",
    PAYSLIP_READY: "Your payslip for {period} is ready",
    REIMBURSEMENT_REQUEST: "{by} asked for a reimbursement: {title}",
    REIMBURSEMENT_DECIDED_APPROVED: "Your reimbursement ({title}) was approved",
    REIMBURSEMENT_DECIDED_REFUSED: "Your reimbursement ({title}) was refused",
    ANNOUNCEMENT: "News: {title}",
  },
  fr: {
    CLOCK_EVENT_CLOCK_IN: "Arrivée enregistrée à {at}",
    CLOCK_EVENT_MEAL_START: "Début du repas enregistré à {at}",
    CLOCK_EVENT_MEAL_END: "Retour de repas enregistré à {at}",
    CLOCK_EVENT_BREAK_START: "Début de pause enregistré à {at}",
    CLOCK_EVENT_BREAK_END: "Retour de pause enregistré à {at}",
    CLOCK_EVENT_CLOCK_OUT: "Départ enregistré à {at}",
    LATE_ARRIVAL_self: "Votre journée commençait à {start} et vous n’avez pas pointé à l’heure",
    LATE_ARRIVAL_team: "{who} est en retard : la journée commençait à {start}",
    MISSED_CLOCK_OUT_soon: "Votre journée s’est terminée à {end} et vous n’avez pas pointé votre départ",
    MISSED_CLOCK_OUT_self: "Votre départ du {date} manque : demandez une correction dans Mes RH",
    MISSED_CLOCK_OUT_team: "{who} n’a pas pointé son départ le {date}",
    LOCATION_FLAG: "{who} a pointé hors des lieux autorisés ({place}, à {distance} m)",
    BREAK_OVERDUE_MEAL_DUE: "Il est temps de prendre votre pause repas",
    BREAK_OVERDUE_REST_DUE: "Il est temps de prendre votre pause",
    BREAK_OVERDUE_MEAL_LONG: "Votre pause repas payée est terminée : le temps en plus n’est pas payé",
    BREAK_OVERDUE_REST_LONG: "Votre pause payée est terminée : le temps en plus n’est pas payé",
    CORRECTION_REQUEST: "{who} demande une correction de sa présence du {date}",
    CORRECTION_DECIDED_APPROVED: "Votre correction de présence du {date} a été acceptée",
    CORRECTION_DECIDED_REFUSED: "Votre correction de présence du {date} a été refusée",
    TIMESHEET_SUBMITTED: "{who} a envoyé sa feuille de temps ({period})",
    TIMESHEET_DECIDED_APPROVED: "Votre feuille de temps ({period}) a été approuvée",
    TIMESHEET_DECIDED_REOPENED: "Votre feuille de temps ({period}) a été rouverte",
    LEAVE_REQUEST: "{by} demande un congé ({title})",
    LEAVE_DECIDED_APPROVED: "Votre congé ({title}) a été accepté",
    LEAVE_DECIDED_REFUSED: "Votre congé ({title}) a été refusé",
    PAYROLL_STATUS_PREPARED: "{by} a préparé la paie ({period}) : elle doit être approuvée avant le paiement",
    PAYROLL_STATUS_APPROVED: "{by} a approuvé la paie ({period})",
    PAYROLL_STATUS_RETURNED: "{by} a renvoyé la paie ({period}) en brouillon",
    PAYSLIP_READY: "Votre fiche de paie ({period}) est disponible",
    REIMBURSEMENT_REQUEST: "{by} demande un remboursement : {title}",
    REIMBURSEMENT_DECIDED_APPROVED: "Votre remboursement ({title}) a été accepté",
    REIMBURSEMENT_DECIDED_REFUSED: "Votre remboursement ({title}) a été refusé",
    ANNOUNCEMENT: "Annonce : {title}",
  },
  es: {
    CLOCK_EVENT_CLOCK_IN: "Entrada registrada a las {at}",
    CLOCK_EVENT_MEAL_START: "Inicio de comida registrado a las {at}",
    CLOCK_EVENT_MEAL_END: "Regreso de comida registrado a las {at}",
    CLOCK_EVENT_BREAK_START: "Inicio de pausa registrado a las {at}",
    CLOCK_EVENT_BREAK_END: "Regreso de pausa registrado a las {at}",
    CLOCK_EVENT_CLOCK_OUT: "Salida registrada a las {at}",
    LATE_ARRIVAL_self: "Su jornada empezaba a las {start} y no ha fichado a tiempo",
    LATE_ARRIVAL_team: "{who} llega tarde: la jornada empezaba a las {start}",
    MISSED_CLOCK_OUT_soon: "Su jornada terminó a las {end} y aún no ha fichado la salida",
    MISSED_CLOCK_OUT_self: "Falta su salida del {date}: pida una corrección en Mi RR. HH.",
    MISSED_CLOCK_OUT_team: "{who} no fichó la salida el {date}",
    LOCATION_FLAG: "{who} fichó fuera de los lugares permitidos ({place}, a {distance} m)",
    BREAK_OVERDUE_MEAL_DUE: "Es hora de su pausa para comer",
    BREAK_OVERDUE_REST_DUE: "Es hora de su pausa",
    BREAK_OVERDUE_MEAL_LONG: "Su pausa pagada para comer terminó: el tiempo extra no se paga",
    BREAK_OVERDUE_REST_LONG: "Su pausa pagada terminó: el tiempo extra no se paga",
    CORRECTION_REQUEST: "{who} pide corregir su asistencia del {date}",
    CORRECTION_DECIDED_APPROVED: "Su corrección de asistencia del {date} fue aprobada",
    CORRECTION_DECIDED_REFUSED: "Su corrección de asistencia del {date} fue rechazada",
    TIMESHEET_SUBMITTED: "{who} envió su hoja de horas ({period})",
    TIMESHEET_DECIDED_APPROVED: "Su hoja de horas ({period}) fue aprobada",
    TIMESHEET_DECIDED_REOPENED: "Su hoja de horas ({period}) fue reabierta",
    LEAVE_REQUEST: "{by} pidió días libres ({title})",
    LEAVE_DECIDED_APPROVED: "Sus días libres ({title}) fueron aprobados",
    LEAVE_DECIDED_REFUSED: "Sus días libres ({title}) fueron rechazados",
    PAYROLL_STATUS_PREPARED: "{by} preparó la nómina ({period}): debe aprobarse antes del pago",
    PAYROLL_STATUS_APPROVED: "{by} aprobó la nómina ({period})",
    PAYROLL_STATUS_RETURNED: "{by} devolvió la nómina ({period}) a borrador",
    PAYSLIP_READY: "Su recibo de pago ({period}) está listo",
    REIMBURSEMENT_REQUEST: "{by} pidió un reembolso: {title}",
    REIMBURSEMENT_DECIDED_APPROVED: "Su reembolso ({title}) fue aprobado",
    REIMBURSEMENT_DECIDED_REFUSED: "Su reembolso ({title}) fue rechazado",
    ANNOUNCEMENT: "Noticia: {title}",
  },
};

const INTL: Record<Locale, string> = { en: "en-US", fr: "fr-FR", es: "es-ES" };

/**
 * The sentence of an HR notification. `data` may hold calendar dates (YYYY-MM-DD) in `date`, `from` and `to`, an
 * instant in `at` with its `zone`, and times of day (HH:MM) in `start` and `end`.
 */
export function hrAlertText(type: HrAlertType, data: Record<string, unknown>, locale: Locale): string {
  const raw = (key: string) => (data[key] === undefined || data[key] === null ? "" : String(data[key]));
  const day = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? new Intl.DateTimeFormat(INTL[locale], { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value)) : value);
  const clock = (value: string) =>
    /^\d{2}:\d{2}$/.test(value) ? new Intl.DateTimeFormat(INTL[locale], { timeStyle: "short", timeZone: "UTC" }).format(new Date(`2026-01-01T${value}:00Z`)) : value;
  const values: Record<string, string> = {
    who: raw("who"),
    by: raw("by"),
    title: raw("title"),
    place: raw("place"),
    distance: raw("distance"),
    date: day(raw("date")),
    start: clock(raw("start")),
    end: clock(raw("end")),
    at: raw("at") ? new Intl.DateTimeFormat(INTL[locale], { timeStyle: "short", timeZone: raw("zone") || undefined }).format(new Date(raw("at"))) : "",
    // Older payslip notifications hold the period as text in `title`.
    period: raw("from") ? `${day(raw("from"))} – ${day(raw("to"))}` : raw("title"),
  };
  const words = TEXT[locale];
  const sentence = words[`${type}_${raw("variant") || raw("status")}`] ?? words[type] ?? "";
  return sentence.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "").replace(/[ ]/g, " ");
}
