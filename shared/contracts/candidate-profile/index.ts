export interface Employment {
  id: string;
  jobTitle: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string;
  currentlyWorkHere: boolean;
  description: string;
}

export interface Education {
  id: string;
  degreeName: string;
  school: string;
  degree: string;
  fieldOfStudy: string;
  currentlyAttending: boolean;
  startDate: string;
  endDate: string;
  gpa: string;
}

export interface CandidateProfile {
  profileName: string;
  nameData: { firstName: string; lastName: string; preferredName: boolean };
  addressData: { line1: string; city: string; state: string; postalCode: string; country: string };
  contactData: { phoneDeviceType: string; phoneCountryCode: string; phoneNumber: string; email: string };
  jobData: Employment[];
  educationData: Education[];
  languageData: unknown[];
  skillsData: unknown[];
  resumeData: { resumeBase64: string; fileName: string; fileSize: number; dateUploaded: string };
  websiteData: { websites: unknown[] };
  employmentData: { gender: string; ethnicity: string };
}

export interface CandidateProfileRecord {
  id: string;
  profile: CandidateProfile;
  studio: Record<string, unknown>;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
