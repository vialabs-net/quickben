export { support } from "./plugin";
export { defineProcess } from "./process";
export { watch } from "./watch";
export { days, hours, minutes } from "./time";
export { cleanEmail, defineChannel, emailChannel } from "./channel";
export { chatChannel, receiveMessage } from "./chat";
export { defaultVariables, firstName } from "./options";
export { runSupport } from "./run";
export { eraseSubject, moveSubject } from "./subjects";
export { receiveEmail } from "./inbox";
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
  setReview,
  setSeverity,
  setStatus,
} from "./incidents";
export { createCause, listCauses, mergeCauses, readCause, updateCause } from "./causes";
export { previewReply, reportUndelivered, sendGroupReply, sendReply, sendTest } from "./replies";
export { casesOf, readBoard, readIncident, readTeam } from "./board";
export { SupportError } from "./errors";
export {
  documentToText,
  messageDocument,
  renderEmail,
  textToDocument,
} from "@quickben/plugin-templates/email";
export { SUPPORT_COLLECTIONS } from "./collections";

export type { SupportPlugin } from "./plugin";
export type {
  DatumDefinition,
  FactDefinition,
  Inbox,
  Level,
  LinkDefinition,
  Named,
  OverdueEmails,
  People,
  PersonLine,
  PersonMatch,
  SupportChange,
  SupportIcon,
  SupportOptions,
  TeamMember,
  VariableContext,
  VariableDefinition,
  Warning,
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
export type { ChatChannelOptions, InboundIncident, InboundMessage } from "./chat";
export type { Undelivered } from "./replies";
export type {
  EmailBrand,
  MessageDocument,
  RenderedEmail,
  VariableValues,
} from "@quickben/plugin-templates/email";
export type { WorkingHours } from "./hours";
export type { DetectionResult } from "./detection";
export type { SupportRun } from "./run";
export type { CauseInput, ReplyInput } from "./causes";
export type { Received } from "./inbox";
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
  SavedReply,
  StaffActor,
  Status,
} from "./records";
export type { Board, IncidentDetail, TeamLoad } from "./schemas";
