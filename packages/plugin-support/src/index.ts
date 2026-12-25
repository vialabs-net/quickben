export { support } from "./plugin";
export { defineProcess } from "./process";
export { watch } from "./watch";
export { days, hours, minutes } from "./time";
export { cleanEmail, defineChannel, emailChannel } from "./channel";
export { defaultVariables, firstName } from "./options";
export { runSupport } from "./run";
export { eraseSubject, moveSubject } from "./subjects";
export {
  addNote,
  assignIncident,
  closeIncident,
  confirmCause,
  createIncident,
  handOff,
  openAgain,
  saveDatum,
  setContact,
  setSeverity,
  setStatus,
} from "./incidents";
export { createCause, listCauses, mergeCauses, readCause, updateCause } from "./causes";
export { groupRecipients, previewReply, sendGroupReply, sendReply, sendTest } from "./replies";
export { readBoard, readIncident } from "./board";
export { listPermissions, permissionMode, setPermission } from "./permissions";
export { SupportError } from "./errors";
export { messageDocument } from "./document";
export { documentToText, textToDocument } from "./message";
export { renderEmail } from "./email";
export { SUPPORT_COLLECTIONS } from "./collections";

export type { SupportPlugin } from "./plugin";
export type {
  FactDefinition,
  LinkDefinition,
  Named,
  People,
  PersonLine,
  PersonMatch,
  StaffMember,
  SupportChange,
  SupportIcon,
  SupportOptions,
  VariableContext,
  VariableDefinition,
} from "./options";
export type {
  CauseSeed,
  DetectedDatum,
  Detector,
  DetectorInput,
  Facts,
  Observation,
  PastStep,
  Problem,
  ProcessStep,
  Related,
  ReplySeed,
  Resolver,
  Severity,
  Signal,
  Subject,
  SubjectWithFacts,
  SupportProcess,
} from "./process";
export type { Watch, WatchContext, WatchInput } from "./watch";
export type {
  Channel,
  ChannelAvailability,
  EmailChannelOptions,
  OutgoingMessage,
  SendResult,
} from "./channel";
export type { MessageDocument } from "./document";
export type { VariableValues } from "./message";
export type { EmailBrand, RenderedEmail } from "./email";
export type { WorkingHours } from "./hours";
export type { DetectionResult } from "./detection";
export type { SupportRun } from "./run";
export type { CauseCounts, CauseInput, ReplyInput } from "./causes";
export type { HandOff, NewIncident } from "./incidents";
export type { Draft, Exclusion, GroupReply, Reply } from "./replies";
export type { RefusalReason } from "./errors";
export type {
  ActionRecord,
  ActionState,
  Actor,
  CauseRecord,
  Contact,
  EventRecord,
  EventType,
  IncidentRecord,
  PermissionMode,
  SavedReply,
  StaffActor,
  Status,
} from "./records";
export type { Board, IncidentDetail } from "./schemas";
