export interface Resume {
  company: string;
  title: string;
  summary: string;
  skills: Record<string, string[]>[];
  experience: { title: string; company: string; sentences: string[] }[];
  education: { degree: string }[];
}
