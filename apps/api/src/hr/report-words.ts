import type { CrmLocale, HrReportKind, TimesheetFlag } from "@kouland/contracts";

type Column =
  | "employee" | "number" | "department" | "date" | "schedule" | "firstIn" | "lastOut" | "worked" | "regular" | "overtime" | "double" | "meal" | "breaks" | "late" | "early"
  | "notes" | "periodStart" | "periodEnd" | "status" | "leavePaid" | "leaveUnpaid" | "daysWorked" | "lateDays" | "absentDays" | "approvedBy"
  | "payDate" | "runKind" | "hours" | "gross" | "taxes" | "deductions" | "net" | "employer" | "currency";

interface Words {
  titles: Record<HrReportKind, string>;
  columns: Record<Column, string>;
  flags: Record<TimesheetFlag | "OUTSIDE", string>;
  statuses: Record<"OPEN" | "SUBMITTED" | "APPROVED", string>;
  kinds: Record<"REGULAR" | "CORRECTION", string>;
  total: string;
  everyone: string;
  made: (when: string, by: string) => string;
  confidential: string;
  empty: string;
  page: (page: number, pages: number) => string;
}

/** The words of the HR reports, in the language of the person who asks for them. */
export const REPORT_WORDS: Record<CrmLocale, Words> = {
  en: {
    titles: { attendance: "Attendance report", timesheets: "Timesheet report", payroll: "Payroll report" },
    columns: {
      employee: "Employee", number: "Number", department: "Department", date: "Date", schedule: "Schedule", firstIn: "Clock-in", lastOut: "Clock-out", worked: "Worked (h)", regular: "Regular (h)",
      overtime: "Overtime (h)", double: "Double (h)", meal: "Meal (min)", breaks: "Breaks (min)", late: "Late (min)", early: "Left early (min)", notes: "Notes", periodStart: "From", periodEnd: "To",
      status: "Status", leavePaid: "Paid leave (h)", leaveUnpaid: "Unpaid leave (h)", daysWorked: "Days worked", lateDays: "Late days", absentDays: "Absences", approvedBy: "Approved by",
      payDate: "Pay date", runKind: "Type", hours: "Hours", gross: "Gross", taxes: "Taxes", deductions: "Deductions", net: "Net", employer: "Employer taxes", currency: "Currency",
    },
    flags: {
      MISSING_PUNCH: "Missing clock-out", IN_PROGRESS: "In progress", PENDING_CORRECTION: "Correction waiting", ABSENT: "Absent", LATE: "Late", EARLY_LEAVE: "Left early", MEAL_MISSED: "Meal missed",
      MEAL_SHORT: "Meal too short", BREAK_MISSED: "Break missed", BREAK_LONG: "Break too long", OUTSIDE: "Outside the allowed places",
    },
    statuses: { OPEN: "Open", SUBMITTED: "Sent", APPROVED: "Approved" },
    kinds: { REGULAR: "Regular", CORRECTION: "Correction" },
    total: "Total", everyone: "All employees", made: (when, by) => `Prepared ${when} by ${by}`, confidential: "Confidential", empty: "Nothing for these dates.", page: (p, n) => `Page ${p} of ${n}`,
  },
  fr: {
    titles: { attendance: "Rapport de présence", timesheets: "Rapport des feuilles de temps", payroll: "Rapport de paie" },
    columns: {
      employee: "Employé", number: "Numéro", department: "Département", date: "Date", schedule: "Horaire", firstIn: "Arrivée", lastOut: "Départ", worked: "Travail (h)", regular: "Normales (h)",
      overtime: "Suppl. (h)", double: "Doubles (h)", meal: "Repas (min)", breaks: "Pauses (min)", late: "Retard (min)", early: "Départ avancé (min)", notes: "Remarques", periodStart: "Du", periodEnd: "Au",
      status: "Statut", leavePaid: "Congés payés (h)", leaveUnpaid: "Congés non payés (h)", daysWorked: "Jours travaillés", lateDays: "Jours en retard", absentDays: "Absences", approvedBy: "Approuvée par",
      payDate: "Date de paie", runKind: "Type", hours: "Heures", gross: "Brut", taxes: "Impôts", deductions: "Retenues", net: "Net", employer: "Charges employeur", currency: "Devise",
    },
    flags: {
      MISSING_PUNCH: "Départ manquant", IN_PROGRESS: "En cours", PENDING_CORRECTION: "Correction en attente", ABSENT: "Absent", LATE: "Retard", EARLY_LEAVE: "Parti plus tôt", MEAL_MISSED: "Repas non pris",
      MEAL_SHORT: "Repas trop court", BREAK_MISSED: "Pause non prise", BREAK_LONG: "Pause trop longue", OUTSIDE: "Hors des lieux autorisés",
    },
    statuses: { OPEN: "Ouverte", SUBMITTED: "Envoyée", APPROVED: "Approuvée" },
    kinds: { REGULAR: "Normale", CORRECTION: "Correction" },
    total: "Total", everyone: "Tous les employés", made: (when, by) => `Établi le ${when} par ${by}`, confidential: "Confidentiel", empty: "Rien pour ces dates.", page: (p, n) => `Page ${p} sur ${n}`,
  },
  es: {
    titles: { attendance: "Informe de asistencia", timesheets: "Informe de hojas de horas", payroll: "Informe de nómina" },
    columns: {
      employee: "Empleado", number: "Número", department: "Departamento", date: "Fecha", schedule: "Horario", firstIn: "Entrada", lastOut: "Salida", worked: "Trabajo (h)", regular: "Normales (h)",
      overtime: "Extra (h)", double: "Dobles (h)", meal: "Comida (min)", breaks: "Pausas (min)", late: "Retraso (min)", early: "Salida antes (min)", notes: "Notas", periodStart: "Desde", periodEnd: "Hasta",
      status: "Estado", leavePaid: "Permiso pagado (h)", leaveUnpaid: "Permiso no pagado (h)", daysWorked: "Días trabajados", lateDays: "Días con retraso", absentDays: "Ausencias", approvedBy: "Aprobada por",
      payDate: "Fecha de pago", runKind: "Tipo", hours: "Horas", gross: "Bruto", taxes: "Impuestos", deductions: "Deducciones", net: "Neto", employer: "Cargas del empleador", currency: "Moneda",
    },
    flags: {
      MISSING_PUNCH: "Falta la salida", IN_PROGRESS: "En curso", PENDING_CORRECTION: "Corrección pendiente", ABSENT: "Ausente", LATE: "Retraso", EARLY_LEAVE: "Salió antes", MEAL_MISSED: "Comida no tomada",
      MEAL_SHORT: "Comida demasiado corta", BREAK_MISSED: "Pausa no tomada", BREAK_LONG: "Pausa demasiado larga", OUTSIDE: "Fuera de los lugares permitidos",
    },
    statuses: { OPEN: "Abierta", SUBMITTED: "Enviada", APPROVED: "Aprobada" },
    kinds: { REGULAR: "Normal", CORRECTION: "Corrección" },
    total: "Total", everyone: "Todos los empleados", made: (when, by) => `Preparado el ${when} por ${by}`, confidential: "Confidencial", empty: "Nada para estas fechas.", page: (p, n) => `Página ${p} de ${n}`,
  },
};
export type ReportColumn = Column;
