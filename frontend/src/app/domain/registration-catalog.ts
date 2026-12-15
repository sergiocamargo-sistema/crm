export const CITIZEN_GENDERS = [
  { value: 'female', label: 'Feminino' },
  { value: 'male', label: 'Masculino' },
  { value: 'other', label: 'Outro' },
  { value: 'not-informed', label: 'Prefere não informar' },
] as const;

export const CITIZEN_DOCUMENT_TYPES = [
  { value: 'cpf', label: 'CPF' },
  { value: 'rg', label: 'RG' },
  { value: 'cra', label: 'CRA (Secretaria de Saúde)' },
  { value: 'cns', label: 'CNS (Cartão Nacional de Saúde)' },
  { value: 'other', label: 'Outro documento' },
] as const;

export const CITIZEN_SOCIAL_NETWORKS = [
  { label: 'Instagram', icon: 'instagram' },
  { label: 'Facebook', icon: 'facebook' },
  { label: 'LinkedIn', icon: 'linkedin' },
  { label: 'YouTube', icon: 'youtube' },
  { label: 'X', icon: 'x' },
] as const;
