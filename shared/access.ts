import type { DisciplineType, Student } from './types.js';

export type AccountRole = 'administrator' | 'collaborator';

export type Session = { mode: 'local' } | { mode: 'shared'; role: AccountRole | null };

export type ConductStudent = Pick<Student, 'id' | 'name' | 'grade' | 'section'> & {
  ready: boolean;
  confirmed: boolean;
};

export type ConductDetail = ConductStudent & Pick<Student, 'updatedAt' | 'discipline'> & {
  closed: boolean;
  types: DisciplineType[];
};
