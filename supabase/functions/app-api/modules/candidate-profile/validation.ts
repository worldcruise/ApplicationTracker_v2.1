import type { CandidateProfile } from "../../../../../shared/contracts/candidate-profile/index.ts";
import { ApiError } from "../../shared/errors.ts";
import { exact, isObject, present, text, validJobUrl } from "../../shared/validation.ts";

function invalid(): never {
  throw new ApiError(422, "INVALID_PROFILE", "Check the candidate profile fields and revision.");
}

type Decoder<T> = (input: unknown) => T;

// Decode in the FE-04 editor's key order even when PostgreSQL reorders JSONB.
// The client compares a pending draft with the saved profile after a lost reply.
function fields<T extends object>(shape: { [K in keyof T]: Decoder<T[K]> }): Decoder<T> {
  const keys = Object.keys(shape) as (keyof T & string)[];
  return (input) => {
    if (!exact(input, keys.join(" "))) invalid();
    const result = {} as T;
    for (const key of keys) result[key] = shape[key](input[key]);
    return result;
  };
}

function list<T>(decode: Decoder<T>): Decoder<T[]> {
  return (input) => Array.isArray(input) ? input.map(decode) : invalid();
}

function stringValue(value: unknown): string {
  if (
    !text(value) || /^\s*(?:data:[^,]*;base64,|JVBERi0[A-Za-z\d+/]{8}|UEsDB[A-Za-z\d+/]{10})/i.test(value)
  ) invalid();
  return value;
}
const flag = (value: unknown) => typeof value === "boolean" ? value : invalid();
const size = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
const empty = (value: unknown) => value === "" ? "" : invalid();

export const storedProfile = fields<CandidateProfile>({
  profileName: stringValue,
  nameData: fields({ firstName: stringValue, lastName: stringValue, preferredName: flag }),
  addressData: fields({
    line1: stringValue,
    city: stringValue,
    state: stringValue,
    postalCode: stringValue,
    country: stringValue,
  }),
  contactData: fields({
    phoneDeviceType: stringValue,
    phoneCountryCode: stringValue,
    phoneNumber: stringValue,
    email: stringValue,
  }),
  jobData: list(fields({
    id: stringValue,
    jobTitle: stringValue,
    company: stringValue,
    location: stringValue,
    startDate: stringValue,
    endDate: stringValue,
    currentlyWorkHere: flag,
    description: stringValue,
  })),
  educationData: list(fields({
    id: stringValue,
    degreeName: stringValue,
    school: stringValue,
    degree: stringValue,
    fieldOfStudy: stringValue,
    currentlyAttending: flag,
    startDate: stringValue,
    endDate: stringValue,
    gpa: stringValue,
  })),
  languageData: list(fields({ language: stringValue, proficiency: stringValue, fluent: flag })),
  skillsData: list(stringValue),
  resumeData: fields({
    fileName: stringValue,
    fileSize: size,
    dateUploaded: stringValue,
    resumeBase64: empty,
  }),
  websiteData: fields({ websites: list(stringValue) }),
  employmentData: fields({ gender: empty, ethnicity: empty }),
});

// Match the FE-04 editor and the authenticated database write boundary.
// Keep reads separate so a candidate can still correct legacy field values.
function validateValues(profile: CandidateProfile) {
  const { profileName, nameData, contactData, skillsData, websiteData } = profile;
  if (
    !profileName.trim() || !nameData.firstName.trim() || !nameData.lastName.trim() ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactData.email) ||
    !/^[+()\d .-]*$/.test(contactData.phoneNumber) || skillsData.length > 25 ||
    !websiteData.websites.every(validJobUrl) ||
    profile.jobData.some((row) => !row.company.trim() || !row.jobTitle.trim()) ||
    profile.educationData.some((row) => !row.school.trim()) ||
    profile.languageData.some((row) => !isObject(row) || !present(row.language))
  ) invalid();
  const month = /^(\d{4}-(0[1-9]|1[0-2]))?$/;
  for (const { startDate, endDate } of [...profile.jobData, ...profile.educationData]) {
    if (!month.test(startDate) || !month.test(endDate) || (endDate && startDate > endDate)) invalid();
  }
}

export function profileInput(input: unknown, update: boolean) {
  if (!exact(input, update ? "profile expectedRevision" : "profile")) invalid();
  const profile = storedProfile(input.profile);
  validateValues(profile);
  return {
    profile,
    expectedRevision: update ? revision(input.expectedRevision) : undefined,
  };
}

export function revision(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : invalid();
}
