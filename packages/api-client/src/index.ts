import {
  githubAppRegistrationSchema,
  githubConnectionSchema,
  githubInstallationSchema,
  githubRepositoryListSchema,
  githubRepositorySchema,
  githubSetupSchema,
  type CreateGithubRepositoryInput,
  type FinishGithubAppInput,
  type StartGithubAppInput,
  type LinkGithubRepositoryInput,
  activitySchema,
  callSchema,
  transferTargetsSchema,
  customerEmailsSchema,
  applicationDetailSchema,
  employeeDetailSchema,
  employeeDocumentSchema,
  employeeOptionsSchema,
  employeeProfileSchema,
  employeeSummarySchema,
  employmentEventSchema,
  payDetailsSchema,
  bankAccountSchema,
  workScheduleSchema,
  attendanceBoardSchema,
  breakPolicySchema,
  overtimeRuleSchema,
  timesheetListSchema,
  timesheetPeriodSchema,
  timesheetSchema,
  type BreakPolicyInput,
  type OvertimeRuleInput,
  type TimesheetActionInput,
  type TimesheetListQuery,
  type TimesheetReopenInput,
  attendanceCorrectionSchema,
  attendanceDaySchema,
  myAttendanceSchema,
  hrDashboardSchema,
  type AuditQuery,
  type HrReportQuery,
  type HrReportKind,
  type HrDashboardQuery,
  auditPageSchema,
  hrReportSchema,
  hrReportOptionsSchema,
  workLocationSchema,
  type AttendanceDaysQuery,
  type CorrectionDecisionInput,
  type CorrectionInput,
  type CorrectionRecordInput,
  type PunchInput,
  type WorkLocationInput,
  hrSettingsSchema,
  type HrSettingsInput,
  type PayChangeInput,
  type PayDetailsInput,
  type StatusChangeInput,
  type WorkScheduleInput,
  leaveBalanceSchema,
  leaveRequestSchema,
  leaveTypeSchema,
  myHrSchema,
  payRunDetailSchema,
  payRunSummarySchema,
  payslipSchema,
  payslipDetailSchema,
  salaryChangeSchema,
  reimbursementSchema,
  announcementSchema,
  type PaperSize,
  type ReimbursementInput,
  type ReimbursementDecisionInput,
  type REIMBURSEMENT_VIEWS,
  type AnnouncementInput,
  type MyDaysQuery,
  payItemTypeSchema,
  employeePayItemSchema,
  taxRuleSchema,
  ytdSchema,
  type CorrectionRunInput,
  type PayItemTypeInput,
  type EmployeePayItemInput,
  type TaxRuleInput,
  type AllowanceInput,
  type DocumentInput,
  type EmployeeInput,
  type EmployeeListQuery,
  type LeaveDecisionInput,
  type LeaveListQuery,
  type LeaveRequestInput,
  type LeaveTypeInput,
  type PayRunInput,
  type PayslipInput,
  type SelfUpdateInput,
  applicationEventSchema,
  applicationListSchema,
  type ApplicationListQuery,
  type ApplicationNoteInput,
  type UpdateApplicationInput,
  emailMessageSchema,
  emailSettingsSchema,
  inboxMessagesSchema,
  myInboxesSchema,
  phoneSettingsSchema,
  phoneNumberSchema,
  type PhoneNumberInput,
  paymentSchema,
  paymentSetupSchema,
  myPaymentSchema,
  type CreatePaymentInput,
  type MarkPaidInput,
  type PaymentListQuery,
  type SendPaymentInput,
  type UpdatePaymentInput,
  browserPhoneSchema,
  platformIntegrationSchema,
  smsSchema,
  type CallListQuery,
  type ConnectInboxQuery,
  type InboxMessagesQuery,
  type SendCustomerEmailInput,
  type SendEmailInput,
  type UpdateInboxInput,
  type SendSmsInput,
  type SmsListQuery,
  type StartCallInput,
  type UpdateCallInput,
  type TransferCallInput,
  type UpdateIntegrationInput,
  type UpdatePhoneSettingsInput,
  apiErrorSchema,
  appointmentSchema,
  dashboardSchema,
  departmentSchema,
  notificationListSchema,
  supportPlatformsSchema,
  supportReceiptSchema,
  taskSchema,
  ticketDetailSchema,
  ticketSummarySchema,
  ticketUpdateSchema,
  APPLICATION_FORM_FIELDS,
  assignableUsersSchema,
  contactMessageReceiptSchema,
  contactSchema,
  customerDetailSchema,
  customerSummarySchema,
  invitedUserSchema,
  jobApplicationReceiptSchema,
  linkInfoSchema,
  linkReceiptSchema,
  opportunityDetailSchema,
  opportunitySummarySchema,
  pageOf,
  platformSchema,
  proposalSchema,
  sessionUserSchema,
  userSchema,
  currentWorkspaceSchema,
  createdWorkspaceSchema,
  workspaceSchema,
  type CreateWorkspaceInput,
  type OnboardingStep,
  type UpdateWorkspaceInput,
  type AppointmentInput,
  type AppointmentListQuery,
  type ChangePasswordInput,
  type CreateTicketInput,
  type DepartmentInput,
  type PermissionArea,
  type SupportRequestInput,
  type TaskInput,
  type TaskListQuery,
  type TicketListQuery,
  type UpdateTicketInput,
  type ContactInput,
  type ContactMessageReceipt,
  type CreateContactMessageInput,
  type CreateOpportunityInput,
  type CreatePlatformInput,
  type CreateUserInput,
  type CustomerInput,
  type CustomerListQuery,
  type CustomerStage,
  type JobApplicationInput,
  type JobApplicationReceipt,
  type LoginInput,
  type NoteInput,
  type OpportunityListQuery,
  type OpportunityStatusInput,
  type ProposalInput,
  type UpdateOpportunityInput,
  type UpdatePlatformInput,
  type UpdateProfileInput,
  type UpdateUserInput,
} from "@kouland/contracts";
import { z } from "zod";

/** Thrown for every non-2xx response and for network failures (status 0). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Per-field validation messages, when the API rejected the input. */
    readonly fieldErrors: Record<string, string[]> = {},
    /** A machine-readable reason, e.g. "workspaceUnavailable". */
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiClientOptions {
  /** API root including the `/api` prefix, e.g. `http://localhost:4100/api`. */
  baseUrl: string;
  fetch?: typeof fetch;
  /**
   * The workspace (id or slug) the browser tab works in, sent with every request as X-Workspace and added as `?ws=`
   * to addresses the browser opens itself. Read on each request, so the tab can switch workspaces.
   */
  workspace?: () => string | null | undefined;
  /** Called when the API refuses the tab's workspace (closed, archived, or the account left it). */
  onWorkspaceUnavailable?: () => void;
}

interface Parser<T> {
  parse(data: unknown): T;
}

/** For 204 responses. */
const noContent: Parser<void> = { parse: () => undefined };
const idReceipt = z.object({ id: z.string() });

/** `?a=1&b=x` from an object, leaving out empty values. */
function queryString(query: object = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** A JSON body, or a multipart form (for file uploads; the browser sets its Content-Type). */
type RequestBody = { json: unknown } | { form: FormData };

export function createApiClient({ baseUrl, fetch: fetchImpl = fetch, workspace, onWorkspaceUnavailable }: ApiClientOptions) {
  const root = baseUrl.replace(/\/+$/, "");

  /** An address the browser opens itself (downloads, mailbox sign-in), in the tab's workspace. */
  function browserUrl(path: string): string {
    const ws = workspace?.();
    return `${root}${path}${ws ? `${path.includes("?") ? "&" : "?"}ws=${encodeURIComponent(ws)}` : ""}`;
  }

  async function request<T>(method: string, path: string, parser: Parser<T>, body?: RequestBody): Promise<T> {
    let response: Response;
    const ws = workspace?.();
    const headers: Record<string, string> = {
      ...(body && "json" in body ? { "Content-Type": "application/json" } : {}),
      ...(ws ? { "X-Workspace": ws } : {}),
    };
    try {
      response = await fetchImpl(`${root}${path}`, {
        method,
        // The CRM signs in with an httpOnly cookie set by the API; the browser must send it with each call.
        credentials: "include",
        // None for file uploads: the browser sets the multipart Content-Type itself.
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        body: body === undefined ? undefined : "json" in body ? JSON.stringify(body.json) : body.form,
      });
    } catch {
      throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
    }
    const data: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = apiErrorSchema.safeParse(data);
      if (error.success && error.data.code === "workspaceUnavailable") onWorkspaceUnavailable?.();
      throw error.success
        ? new ApiError(error.data.statusCode, error.data.message, error.data.fieldErrors, error.data.code)
        : new ApiError(response.status, "Something went wrong. Please try again.");
    }
    return parser.parse(data);
  }

  return {
    contact: {
      send: (input: CreateContactMessageInput): Promise<ContactMessageReceipt> =>
        request("POST", "/contact", contactMessageReceiptSchema, { json: input }),
    },
    careers: {
      /** Sends a job application with its CV. `locale` is the website language (en, fr or es). */
      apply: (input: JobApplicationInput, cv: Blob, cvName: string, locale: string): Promise<JobApplicationReceipt> => {
        const form = new FormData();
        form.append(APPLICATION_FORM_FIELDS.application, JSON.stringify(input));
        form.append(APPLICATION_FORM_FIELDS.locale, locale);
        form.append(APPLICATION_FORM_FIELDS.cv, cv, cvName);
        return request("POST", "/careers/applications", jobApplicationReceiptSchema, { form });
      },
    },

    // ---- CRM (the browser must be signed in) ----

    auth: {
      login: (input: LoginInput) => request("POST", "/auth/login", sessionUserSchema, { json: input }),
      logout: () => request("POST", "/auth/logout", noContent),
      me: () => request("GET", "/auth/me", sessionUserSchema),
      updateMe: (input: UpdateProfileInput) => request("PATCH", "/auth/me", sessionUserSchema, { json: input }),
      changePassword: (input: ChangePasswordInput) => request("POST", "/auth/password", noContent, { json: input }),
      /** Public: whose invitation or password link this is (410 when expired or used). */
      linkInfo: (token: string) => request("GET", `/auth/links/${encodeURIComponent(token)}`, linkInfoSchema),
      /** Public: choose a password with the link; signs the person in. */
      useLink: (token: string, password: string) =>
        request("POST", `/auth/links/${encodeURIComponent(token)}`, sessionUserSchema, { json: { password } }),
    },
    users: {
      list: () => request("GET", "/users", z.array(userSchema)),
      /** People who can be given work in an area (opportunities, tickets or tasks). */
      assignable: (area: PermissionArea = "SALES") => request("GET", `/users/assignable?area=${area}`, assignableUsersSchema),
      /** Creates the account and emails the invitation. */
      create: (input: CreateUserInput) => request("POST", "/users", invitedUserSchema, { json: input }),
      update: (id: string, input: UpdateUserInput) => request("PATCH", `/users/${id}`, userSchema, { json: input }),
      /** Emails a new invitation, or a link to choose a new password. */
      sendLink: (id: string) => request("POST", `/users/${id}/link`, linkReceiptSchema),
    },
    /** Account owners: every workspace. */
    workspaces: {
      list: () => request("GET", "/workspaces", z.array(workspaceSchema)),
      create: (input: CreateWorkspaceInput) => request("POST", "/workspaces", createdWorkspaceSchema, { json: input }),
      update: (id: string, input: UpdateWorkspaceInput) => request("PATCH", `/workspaces/${id}`, workspaceSchema, { json: input }),
    },
    /** The workspace this tab works in. */
    workspace: {
      get: () => request("GET", "/workspace", currentWorkspaceSchema),
      update: (input: UpdateWorkspaceInput) => request("PATCH", "/workspace", currentWorkspaceSchema, { json: input }),
      /** Marks a setup step done or skipped. */
      completeStep: (step: OnboardingStep) => request("POST", "/workspace/onboarding", currentWorkspaceSchema, { json: { step } }),
    },
    platforms: {
      /** `all`: include inactive platforms (administrators). */
      list: (all = false) => request("GET", `/platforms${all ? "?all=1" : ""}`, z.array(platformSchema)),
      create: (input: CreatePlatformInput) => request("POST", "/platforms", platformSchema, { json: input }),
      update: (id: string, input: UpdatePlatformInput) => request("PATCH", `/platforms/${id}`, platformSchema, { json: input }),
    },
    customers: {
      list: (query?: CustomerListQuery) => request("GET", `/customers${queryString(query)}`, pageOf(customerSummarySchema)),
      get: (id: string) => request("GET", `/customers/${id}`, customerDetailSchema),
      create: (input: CustomerInput) => request("POST", "/customers", idReceipt, { json: input }),
      update: (id: string, input: CustomerInput) => request("PUT", `/customers/${id}`, idReceipt, { json: input }),
      setStage: (id: string, stage: CustomerStage) => request("PATCH", `/customers/${id}/stage`, noContent, { json: { stage } }),
      remove: (id: string) => request("DELETE", `/customers/${id}`, noContent),
      addContact: (id: string, input: ContactInput) => request("POST", `/customers/${id}/contacts`, contactSchema, { json: input }),
      updateContact: (id: string, contactId: string, input: ContactInput) =>
        request("PUT", `/customers/${id}/contacts/${contactId}`, contactSchema, { json: input }),
      removeContact: (id: string, contactId: string) => request("DELETE", `/customers/${id}/contacts/${contactId}`, noContent),
      addNote: (id: string, input: NoteInput) => request("POST", `/customers/${id}/notes`, activitySchema, { json: input }),
    },
    departments: {
      /** `all`: include inactive departments (administrators). */
      list: (all = false) => request("GET", `/departments${all ? "?all=1" : ""}`, z.array(departmentSchema)),
      create: (input: DepartmentInput) => request("POST", "/departments", departmentSchema, { json: input }),
      update: (id: string, input: DepartmentInput) => request("PATCH", `/departments/${id}`, departmentSchema, { json: input }),
    },
    tickets: {
      list: (query?: TicketListQuery) => request("GET", `/tickets${queryString(query)}`, pageOf(ticketSummarySchema)),
      get: (id: string) => request("GET", `/tickets/${id}`, ticketDetailSchema),
      create: (input: CreateTicketInput) => request("POST", "/tickets", idReceipt, { json: input }),
      update: (id: string, input: UpdateTicketInput) => request("PATCH", `/tickets/${id}`, idReceipt, { json: input }),
      comment: (id: string, body: string) => request("POST", `/tickets/${id}/comments`, ticketUpdateSchema, { json: { body } }),
      remove: (id: string) => request("DELETE", `/tickets/${id}`, noContent),
    },
    /** Public: the "Report an issue" form on the website. */
    support: {
      platforms: () => request("GET", "/support/platforms", supportPlatformsSchema),
      send: (input: SupportRequestInput) => request("POST", "/support/tickets", supportReceiptSchema, { json: input }),
    },
    tasks: {
      list: (query?: TaskListQuery) => request("GET", `/tasks${queryString(query)}`, pageOf(taskSchema)),
      create: (input: TaskInput) => request("POST", "/tasks", taskSchema, { json: input }),
      update: (id: string, input: TaskInput) => request("PUT", `/tasks/${id}`, taskSchema, { json: input }),
      setStatus: (id: string, status: "PENDING" | "COMPLETED") => request("PATCH", `/tasks/${id}/status`, taskSchema, { json: { status } }),
      remove: (id: string) => request("DELETE", `/tasks/${id}`, noContent),
    },
    appointments: {
      list: (query?: AppointmentListQuery) => request("GET", `/appointments${queryString(query)}`, pageOf(appointmentSchema)),
      create: (input: AppointmentInput) => request("POST", "/appointments", appointmentSchema, { json: input }),
      update: (id: string, input: AppointmentInput) => request("PUT", `/appointments/${id}`, appointmentSchema, { json: input }),
      remove: (id: string) => request("DELETE", `/appointments/${id}`, noContent),
    },
    notifications: {
      list: () => request("GET", "/notifications", notificationListSchema),
      read: (id: string) => request("POST", `/notifications/${id}/read`, noContent),
      readAll: () => request("POST", "/notifications/read-all", noContent),
    },
    dashboard: {
      get: (platformId?: string) => request("GET", `/dashboard${queryString({ platformId })}`, dashboardSchema),
    },
    /** A platform's webhook (administrators). */
    integrations: {
      get: (platformId: string) => request("GET", `/platforms/${platformId}/integration`, platformIntegrationSchema),
      setEnabled: (platformId: string, input: UpdateIntegrationInput) =>
        request("PATCH", `/platforms/${platformId}/integration`, platformIntegrationSchema, { json: input }),
      rotateSecret: (platformId: string) => request("POST", `/platforms/${platformId}/integration/secret`, platformIntegrationSchema),
    },
    /** Shared company inboxes (Google Workspace or Microsoft 365). */
    email: {
      /** Settings → Emails (administrators). */
      settings: () => request("GET", "/email/settings", emailSettingsSchema),
      updateInbox: (id: string, input: UpdateInboxInput) => request("PATCH", `/email/inboxes/${id}`, noContent, { json: input }),
      removeInbox: (id: string) => request("DELETE", `/email/inboxes/${id}`, noContent),
      /** Address to open in the browser (not fetched) to connect or reconnect an inbox. */
      connectUrl: (provider: "google" | "microsoft", query?: ConnectInboxQuery) => browserUrl(`/email/connect/${provider}${queryString(query)}`),
      /** The inboxes the signed-in person may use. */
      inboxes: () => request("GET", "/email/inboxes", myInboxesSchema),
      messages: (inboxId: string, query?: InboxMessagesQuery) => request("GET", `/email/inboxes/${inboxId}/messages${queryString(query)}`, inboxMessagesSchema),
      message: (inboxId: string, messageId: string) => request("GET", `/email/inboxes/${inboxId}/messages/${encodeURIComponent(messageId)}`, emailMessageSchema),
      send: (inboxId: string, input: SendEmailInput) => request("POST", `/email/inboxes/${inboxId}/messages`, noContent, { json: input }),
      forCustomer: (customerId: string) => request("GET", `/customers/${customerId}/emails`, customerEmailsSchema),
      sendToCustomer: (customerId: string, input: SendCustomerEmailInput) => request("POST", `/customers/${customerId}/emails`, noContent, { json: input }),
    },
    /** Kouland's employees: records, time off, payroll records (HR access), and My HR for everyone. */
    hr: {
      employees: (query?: EmployeeListQuery) => request("GET", `/hr/employees${queryString(query)}`, pageOf(employeeSummarySchema)),
      employeeOptions: (except?: string) => request("GET", `/hr/employees/options${queryString({ except })}`, employeeOptionsSchema),
      employee: (id: string) => request("GET", `/hr/employees/${id}`, employeeDetailSchema),
      createEmployee: (input: EmployeeInput) => request("POST", "/hr/employees", employeeDetailSchema, { json: input }),
      updateEmployee: (id: string, input: EmployeeInput) => request("PUT", `/hr/employees/${id}`, employeeDetailSchema, { json: input }),
      removeEmployee: (id: string) => request("DELETE", `/hr/employees/${id}`, noContent),
      /** Activates, puts on leave, suspends or terminates; recorded in the history. */
      changeStatus: (id: string, input: StatusChangeInput) => request("POST", `/hr/employees/${id}/status`, employeeDetailSchema, { json: input }),
      /** A dated pay change (Payroll edit), recorded in the history. */
      changePay: (id: string, input: PayChangeInput) => request("POST", `/hr/employees/${id}/pay`, employeeDetailSchema, { json: input }),
      history: (id: string) => request("GET", `/hr/employees/${id}/history`, z.array(employmentEventSchema)),
      payDetails: (id: string) => request("GET", `/hr/employees/${id}/pay-details`, payDetailsSchema),
      updatePayDetails: (id: string, input: PayDetailsInput) => request("PUT", `/hr/employees/${id}/pay-details`, payDetailsSchema, { json: input }),
      /** The full bank account (Payroll edit); every look is recorded. */
      revealBank: (id: string) => request("POST", `/hr/employees/${id}/pay-details/bank`, bankAccountSchema),
      /** Address of the profile photo, for an <img> (not fetched); `version` busts the browser cache after a change. */
      photoUrl: (id: string, version?: string | number) => browserUrl(`/hr/employees/${id}/photo${version ? `?v=${encodeURIComponent(String(version))}` : ""}`),
      uploadPhoto: (id: string, file: Blob, fileName = "photo.jpg") => {
        const form = new FormData();
        form.append("file", file, fileName);
        return request("PUT", `/hr/employees/${id}/photo`, noContent, { form });
      },
      removePhoto: (id: string) => request("DELETE", `/hr/employees/${id}/photo`, noContent),
      schedules: (all = false) => request("GET", `/hr/schedules${all ? "?all=1" : ""}`, z.array(workScheduleSchema)),
      createSchedule: (input: WorkScheduleInput) => request("POST", "/hr/schedules", workScheduleSchema, { json: input }),
      updateSchedule: (id: string, input: WorkScheduleInput) => request("PUT", `/hr/schedules/${id}`, workScheduleSchema, { json: input }),
      removeSchedule: (id: string) => request("DELETE", `/hr/schedules/${id}`, noContent),
      settings: () => request("GET", "/hr/settings", hrSettingsSchema),
      updateSettings: (input: HrSettingsInput) => request("PUT", "/hr/settings", hrSettingsSchema, { json: input }),
      employeeTimeOff: (id: string, year?: number) =>
        request("GET", `/hr/employees/${id}/time-off${queryString({ year })}`, z.object({ balances: z.array(leaveBalanceSchema), requests: z.array(leaveRequestSchema) })),
      setAllowance: (id: string, input: AllowanceInput) => request("PUT", `/hr/employees/${id}/allowances`, noContent, { json: input }),
      employeePayslips: (id: string) => request("GET", `/hr/employees/${id}/payslips`, z.array(payslipSchema)),
      addDocument: (id: string, input: DocumentInput, file: Blob, fileName: string) => {
        const form = new FormData();
        form.append("name", input.name);
        form.append("category", input.category ?? "OTHER");
        form.append("file", file, fileName);
        return request("POST", `/hr/employees/${id}/documents`, employeeDocumentSchema, { form });
      },
      /** Address of a document, to open in the browser (not fetched). */
      documentUrl: (id: string, documentId: string, download = false) => browserUrl(`/hr/employees/${id}/documents/${documentId}${download ? "?download=1" : ""}`),
      removeDocument: (id: string, documentId: string) => request("DELETE", `/hr/employees/${id}/documents/${documentId}`, noContent),
      leaveTypes: (all = false) => request("GET", `/hr/leave/types${all ? "?all=1" : ""}`, z.array(leaveTypeSchema)),
      createLeaveType: (input: LeaveTypeInput) => request("POST", "/hr/leave/types", leaveTypeSchema, { json: input }),
      updateLeaveType: (id: string, input: LeaveTypeInput) => request("PUT", `/hr/leave/types/${id}`, leaveTypeSchema, { json: input }),
      leaveRequests: (query?: LeaveListQuery) => request("GET", `/hr/leave${queryString(query)}`, pageOf(leaveRequestSchema)),
      createLeave: (input: LeaveRequestInput) => request("POST", "/hr/leave", leaveRequestSchema, { json: input }),
      decideLeave: (id: string, input: LeaveDecisionInput) => request("POST", `/hr/leave/${id}/decision`, leaveRequestSchema, { json: input }),
      cancelLeave: (id: string) => request("POST", `/hr/leave/${id}/cancel`, leaveRequestSchema),
      payRuns: () => request("GET", "/hr/pay-runs", z.array(payRunSummarySchema)),
      payRun: (id: string) => request("GET", `/hr/pay-runs/${id}`, payRunDetailSchema),
      createPayRun: (input: PayRunInput) => request("POST", "/hr/pay-runs", payRunDetailSchema, { json: input }),
      finalizePayRun: (id: string) => request("POST", `/hr/pay-runs/${id}/finalize`, payRunDetailSchema),
      recalculatePayRun: (id: string) => request("POST", `/hr/pay-runs/${id}/recalculate`, payRunDetailSchema),
      approvePayRun: (id: string) => request("POST", `/hr/pay-runs/${id}/approve`, payRunDetailSchema),
      returnPayRun: (id: string, reason: string) => request("POST", `/hr/pay-runs/${id}/return`, payRunDetailSchema, { json: { reason } }),
      correctPayRun: (id: string, input: CorrectionRunInput) => request("POST", `/hr/pay-runs/${id}/corrections`, payRunDetailSchema, { json: input }),
      employeeYtd: (id: string, year?: number) => request("GET", `/hr/employees/${id}/ytd${year ? `?year=${year}` : ""}`, ytdSchema),
      myYtd: (year?: number) => request("GET", `/hr/me/ytd${year ? `?year=${year}` : ""}`, ytdSchema),
      payItemTypes: () => request("GET", "/hr/pay-item-types", z.array(payItemTypeSchema)),
      createPayItemType: (input: PayItemTypeInput) => request("POST", "/hr/pay-item-types", payItemTypeSchema, { json: input }),
      updatePayItemType: (id: string, input: PayItemTypeInput) => request("PUT", `/hr/pay-item-types/${id}`, payItemTypeSchema, { json: input }),
      removePayItemType: (id: string) => request("DELETE", `/hr/pay-item-types/${id}`, noContent),
      employeePayItems: (id: string) => request("GET", `/hr/employees/${id}/pay-items`, z.array(employeePayItemSchema)),
      createEmployeePayItem: (id: string, input: EmployeePayItemInput) => request("POST", `/hr/employees/${id}/pay-items`, employeePayItemSchema, { json: input }),
      updateEmployeePayItem: (id: string, input: EmployeePayItemInput) => request("PUT", `/hr/pay-items/${id}`, employeePayItemSchema, { json: input }),
      removeEmployeePayItem: (id: string) => request("DELETE", `/hr/pay-items/${id}`, noContent),
      taxRules: () => request("GET", "/hr/tax-rules", z.array(taxRuleSchema)),
      createTaxRule: (input: TaxRuleInput) => request("POST", "/hr/tax-rules", taxRuleSchema, { json: input }),
      updateTaxRule: (id: string, input: TaxRuleInput) => request("PUT", `/hr/tax-rules/${id}`, taxRuleSchema, { json: input }),
      removeTaxRule: (id: string) => request("DELETE", `/hr/tax-rules/${id}`, noContent),
      removePayRun: (id: string) => request("DELETE", `/hr/pay-runs/${id}`, noContent),
      /** Address of the pay run's CSV, to open in the browser (not fetched). */
      payRunExportUrl: (id: string) => browserUrl(`/hr/pay-runs/${id}/export`),
      payslip: (id: string) => request("GET", `/hr/payslips/${id}`, payslipDetailSchema),
      /** Address of a finalized payslip's PDF, to open in the browser (not fetched). */
      paystubUrl: (id: string, size: PaperSize, download = false) => browserUrl(`/hr/payslips/${id}/pdf${queryString({ size, download: download ? "1" : undefined })}`),
      reimbursements: (view: (typeof REIMBURSEMENT_VIEWS)[number] = "pending") => request("GET", `/hr/reimbursements${queryString({ view })}`, z.array(reimbursementSchema)),
      decideReimbursement: (id: string, input: ReimbursementDecisionInput) => request("POST", `/hr/reimbursements/${id}/decision`, reimbursementSchema, { json: input }),
      /** Address of a reimbursement's receipt (not fetched). */
      receiptUrl: (id: string) => browserUrl(`/hr/reimbursements/${id}/receipt`),
      announcements: () => request("GET", "/hr/announcements", z.array(announcementSchema)),
      createAnnouncement: (input: AnnouncementInput) => request("POST", "/hr/announcements", announcementSchema, { json: input }),
      updateAnnouncement: (id: string, input: AnnouncementInput) => request("PUT", `/hr/announcements/${id}`, announcementSchema, { json: input }),
      removeAnnouncement: (id: string) => request("DELETE", `/hr/announcements/${id}`, noContent),
      myAnnouncements: () => request("GET", "/hr/me/announcements", z.array(announcementSchema)),
      mySalaryHistory: () => request("GET", "/hr/me/salary-history", z.array(salaryChangeSchema)),
      /** The signed-in person's own punches and photos between two dates. */
      myDays: (query: MyDaysQuery) => request("GET", `/hr/me/attendance/days${queryString(query)}`, z.array(attendanceDaySchema)),
      myReimbursements: () => request("GET", "/hr/me/reimbursements", z.array(reimbursementSchema)),
      requestReimbursement: (input: ReimbursementInput, receipt: File | null) => {
        const form = new FormData();
        form.append("amount", String(input.amount));
        form.append("expenseDate", input.expenseDate);
        form.append("description", input.description);
        if (receipt) form.append("file", receipt, receipt.name);
        return request("POST", "/hr/me/reimbursements", reimbursementSchema, { form });
      },
      cancelReimbursement: (id: string) => request("POST", `/hr/me/reimbursements/${id}/cancel`, noContent),
      updatePayslip: (id: string, input: PayslipInput) => request("PUT", `/hr/payslips/${id}`, payslipSchema, { json: input }),
      me: () => request("GET", "/hr/me", myHrSchema),
      updateMe: (input: SelfUpdateInput) => request("PATCH", "/hr/me", employeeProfileSchema, { json: input }),
      /** Address of the signed-in person's own profile photo (not fetched). */
      myPhotoUrl: (version?: string | number) => browserUrl(`/hr/me/photo${version ? `?v=${encodeURIComponent(String(version))}` : ""}`),
      /** A team member's photo, for their manager or department head (not fetched). */
      teamPhotoUrl: (id: string) => browserUrl(`/hr/me/team/${id}/photo`),
      /** HR at a glance (HR view); payroll and attendance blocks need their own access. */
      dashboard: (query: HrDashboardQuery = {}) => request("GET", `/hr/dashboard${queryString(query)}`, hrDashboardSchema),
      /** The reports the person may open, and whom they can filter by. */
      reportOptions: () => request("GET", "/hr/reports/options", hrReportOptionsSchema),
      report: (kind: HrReportKind, query: HrReportQuery) => request("GET", `/hr/reports/${kind}${queryString({ ...query, format: "json" })}`, hrReportSchema),
      /** Address of a report file, to open in the browser (not fetched). */
      reportUrl: (kind: HrReportKind, query: HrReportQuery, format: "csv" | "pdf") => browserUrl(`/hr/reports/${kind}${queryString({ ...query, format })}`),
      audit: (query: AuditQuery = {}) => request("GET", `/hr/audit${queryString(query)}`, auditPageSchema),
      /** The employee accepts the privacy notice of the time clock. */
      acceptPrivacyNotice: (version: number) => request("POST", "/hr/me/attendance/privacy-notice", myAttendanceSchema, { json: { version } }),
      setSmsAlerts: (on: boolean) => request("PUT", "/hr/me/sms-alerts", noContent, { json: { on } }),
      /** The signed-in person's time clock. */
      myAttendance: () => request("GET", "/hr/me/attendance", myAttendanceSchema),
      /** Clock in, meal, break or clock out, with the live photo. */
      punch: (input: PunchInput, photo: Blob) => {
        const form = new FormData();
        for (const [key, value] of Object.entries(input)) if (value !== null && value !== undefined) form.append(key, String(value));
        form.append("file", photo, "photo.jpg");
        return request("POST", "/hr/me/attendance", myAttendanceSchema, { form });
      },
      requestCorrection: (input: CorrectionInput) => request("POST", "/hr/me/attendance/corrections", attendanceCorrectionSchema, { json: input }),
      cancelCorrection: (id: string) => request("POST", `/hr/me/attendance/corrections/${id}/cancel`, noContent),
      /** Attendance of everyone (Attendance access) or of the person's team. */
      attendanceBoard: () => request("GET", "/hr/attendance/board", attendanceBoardSchema),
      attendanceDays: (query: AttendanceDaysQuery) => request("GET", `/hr/attendance/days${queryString(query)}`, z.array(attendanceDaySchema)),
      /** Address of a punch's photo, for an <img> (not fetched). */
      attendancePhotoUrl: (eventId: string) => browserUrl(`/hr/attendance/events/${eventId}/photo`),
      corrections: (view: "pending" | "all" = "pending") => request("GET", `/hr/attendance/corrections${queryString({ view })}`, z.array(attendanceCorrectionSchema)),
      /** The manager or HR corrects an employee's day; it applies at once. */
      recordCorrection: (input: CorrectionRecordInput) => request("POST", "/hr/attendance/corrections", attendanceCorrectionSchema, { json: input }),
      decideCorrection: (id: string, input: CorrectionDecisionInput) => request("POST", `/hr/attendance/corrections/${id}/decision`, attendanceCorrectionSchema, { json: input }),
      workLocations: () => request("GET", "/hr/attendance/locations", z.array(workLocationSchema)),
      createWorkLocation: (input: WorkLocationInput) => request("POST", "/hr/attendance/locations", workLocationSchema, { json: input }),
      updateWorkLocation: (id: string, input: WorkLocationInput) => request("PUT", `/hr/attendance/locations/${id}`, workLocationSchema, { json: input }),
      removeWorkLocation: (id: string) => request("DELETE", `/hr/attendance/locations/${id}`, noContent),
      timesheets: (query: TimesheetListQuery = {}) => request("GET", `/hr/timesheets${queryString(query)}`, timesheetListSchema),
      timesheet: (employeeId: string, period?: string) => request("GET", `/hr/timesheets/${employeeId}${queryString({ period })}`, timesheetSchema),
      approveTimesheet: (employeeId: string, input: TimesheetActionInput) => request("POST", `/hr/timesheets/${employeeId}/approve`, timesheetSchema, { json: input }),
      reopenTimesheet: (employeeId: string, input: TimesheetReopenInput) => request("POST", `/hr/timesheets/${employeeId}/reopen`, timesheetSchema, { json: input }),
      myTimesheet: (period?: string) => request("GET", `/hr/me/timesheet${queryString({ period })}`, timesheetSchema.extend({ periods: z.array(timesheetPeriodSchema) })),
      submitTimesheet: (input: TimesheetActionInput) => request("POST", "/hr/me/timesheet/submit", timesheetSchema, { json: input }),
      breakPolicies: () => request("GET", "/hr/break-policies", z.array(breakPolicySchema)),
      createBreakPolicy: (input: BreakPolicyInput) => request("POST", "/hr/break-policies", breakPolicySchema, { json: input }),
      updateBreakPolicy: (id: string, input: BreakPolicyInput) => request("PUT", `/hr/break-policies/${id}`, breakPolicySchema, { json: input }),
      removeBreakPolicy: (id: string) => request("DELETE", `/hr/break-policies/${id}`, noContent),
      overtimeRules: () => request("GET", "/hr/overtime-rules", z.array(overtimeRuleSchema)),
      createOvertimeRule: (input: OvertimeRuleInput) => request("POST", "/hr/overtime-rules", overtimeRuleSchema, { json: input }),
      updateOvertimeRule: (id: string, input: OvertimeRuleInput) => request("PUT", `/hr/overtime-rules/${id}`, overtimeRuleSchema, { json: input }),
      removeOvertimeRule: (id: string) => request("DELETE", `/hr/overtime-rules/${id}`, noContent),
      requestTimeOff: (input: LeaveRequestInput) => request("POST", "/hr/me/time-off", leaveRequestSchema, { json: input }),
    },
    /** Job applications from the website's careers form (Recruitment access). */
    recruitment: {
      list: (query?: ApplicationListQuery) => request("GET", `/recruitment/applications${queryString(query)}`, applicationListSchema),
      get: (id: string) => request("GET", `/recruitment/applications/${id}`, applicationDetailSchema),
      /** Address of the CV, to open in the browser (not fetched); `download` saves it instead of showing it. */
      cvUrl: (id: string, download = false) => browserUrl(`/recruitment/applications/${id}/cv${download ? "?download=1" : ""}`),
      update: (id: string, input: UpdateApplicationInput) => request("PATCH", `/recruitment/applications/${id}`, applicationDetailSchema, { json: input }),
      addNote: (id: string, input: ApplicationNoteInput) => request("POST", `/recruitment/applications/${id}/notes`, applicationEventSchema, { json: input }),
      remove: (id: string) => request("DELETE", `/recruitment/applications/${id}`, noContent),
    },
    calls: {
      list: (query?: CallListQuery) => request("GET", `/calls${queryString(query)}`, pageOf(callSchema)),
      start: (input: StartCallInput) => request("POST", "/calls", callSchema, { json: input }),
      browserPhone: () => request("GET", "/calls/browser", browserPhoneSchema),
      startBrowser: (input: StartCallInput) => request("POST", "/calls/browser", callSchema, { json: input }),
      update: (id: string, input: UpdateCallInput) => request("PATCH", `/calls/${id}`, callSchema, { json: input }),
      /** Address of a call's voicemail (MP3), for an <audio> player (not fetched). */
      voicemailUrl: (id: string) => browserUrl(`/calls/${id}/voicemail`),
      transferTargets: () => request("GET", "/calls/transfer-targets", transferTargetsSchema),
      /** Puts the caller on hold with music and rings the department or person; the first to answer takes it. */
      transfer: (id: string, input: TransferCallInput) => request("POST", `/calls/${id}/transfer`, callSchema, { json: input }),
      /** Address of a call's recording (MP3), for an <audio> player (not fetched). */
      recordingUrl: (id: string) => browserUrl(`/calls/${id}/recording`),
    },
    sms: {
      list: (query?: SmsListQuery) => request("GET", `/sms${queryString(query)}`, pageOf(smsSchema)),
      send: (input: SendSmsInput) => request("POST", "/sms", smsSchema, { json: input }),
    },
    /** Customers' payments (Square links or recorded by hand) and payments to employees (Payments access). */
    payments: {
      setup: () => request("GET", "/payments/setup", paymentSetupSchema),
      /** The signed-in person's own payments (My HR). */
      mine: () => request("GET", "/payments/mine", z.array(myPaymentSchema)),
      list: (query?: PaymentListQuery) => request("GET", `/payments${queryString(query)}`, pageOf(paymentSchema)),
      get: (id: string) => request("GET", `/payments/${id}`, paymentSchema),
      create: (input: CreatePaymentInput) => request("POST", "/payments", paymentSchema, { json: input }),
      update: (id: string, input: UpdatePaymentInput) => request("PATCH", `/payments/${id}`, paymentSchema, { json: input }),
      markPaid: (id: string, input: MarkPaidInput) => request("POST", `/payments/${id}/paid`, paymentSchema, { json: input }),
      cancel: (id: string) => request("POST", `/payments/${id}/cancel`, paymentSchema),
      send: (id: string, input: SendPaymentInput) => request("POST", `/payments/${id}/send`, paymentSchema, { json: input }),
      refresh: (id: string) => request("POST", `/payments/${id}/refresh`, paymentSchema),
      remove: (id: string) => request("DELETE", `/payments/${id}`, noContent),
    },
    /** GitHub through Kouland's GitHub App (GITHUB access; connecting organizations is for administrators). */
    github: {
      setup: () => request("GET", "/github/setup", githubSetupSchema),
      connection: () => request("GET", "/github/connection", githubConnectionSchema),
      /** Registers the App: the browser then posts `manifest` to `url` on GitHub. */
      startApp: (input: StartGithubAppInput) => request("POST", "/github/app/registration", githubAppRegistrationSchema, { json: input }),
      finishApp: (input: FinishGithubAppInput) => request("POST", "/github/app", noContent, { json: input }),
      removeApp: () => request("DELETE", "/github/app", noContent),
      /** Opened by the browser: goes to GitHub to install the App on an organization. */
      installUrl: () => browserUrl("/github/install"),
      claim: (installationId: number) => request("POST", "/github/installations/claim", githubInstallationSchema, { json: { installationId } }),
      refresh: () => request("POST", "/github/installations/refresh", noContent),
      removeInstallation: (id: string) => request("DELETE", `/github/installations/${id}`, noContent),
      repositories: () => request("GET", "/github/repositories", githubRepositoryListSchema),
      createRepository: (input: CreateGithubRepositoryInput) => request("POST", "/github/repositories", githubRepositorySchema, { json: input }),
      linkRepository: (repoId: number, input: LinkGithubRepositoryInput) => request("PUT", `/github/repositories/${repoId}/platform`, noContent, { json: input }),
    },
    phoneSettings: {
      get: () => request("GET", "/settings/phone", phoneSettingsSchema),
      update: (input: UpdatePhoneSettingsInput) => request("PUT", "/settings/phone", phoneSettingsSchema, { json: input }),
      /** The workspace's numbers: each for no platform (the main line), one, or several. */
      createNumber: (input: PhoneNumberInput) => request("POST", "/settings/phone/numbers", phoneNumberSchema, { json: input }),
      updateNumber: (id: string, input: PhoneNumberInput) => request("PATCH", `/settings/phone/numbers/${id}`, phoneNumberSchema, { json: input }),
      removeNumber: (id: string) => request("DELETE", `/settings/phone/numbers/${id}`, noContent),
    },
    opportunities: {
      list: (query?: OpportunityListQuery) => request("GET", `/opportunities${queryString(query)}`, pageOf(opportunitySummarySchema)),
      get: (id: string) => request("GET", `/opportunities/${id}`, opportunityDetailSchema),
      create: (input: CreateOpportunityInput) => request("POST", "/opportunities", idReceipt, { json: input }),
      update: (id: string, input: UpdateOpportunityInput) => request("PUT", `/opportunities/${id}`, idReceipt, { json: input }),
      setStatus: (id: string, input: OpportunityStatusInput) => request("PATCH", `/opportunities/${id}/status`, noContent, { json: input }),
      remove: (id: string) => request("DELETE", `/opportunities/${id}`, noContent),
      addProposal: (id: string, input: ProposalInput) => request("POST", `/opportunities/${id}/proposals`, proposalSchema, { json: input }),
      updateProposal: (proposalId: string, input: ProposalInput) => request("PUT", `/proposals/${proposalId}`, proposalSchema, { json: input }),
      removeProposal: (proposalId: string) => request("DELETE", `/proposals/${proposalId}`, noContent),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
