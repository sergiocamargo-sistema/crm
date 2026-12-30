import type { CitizenDetail } from '../features/citizens/models/citizen-detail';
import { currentCitizenCalendarDate } from '../features/citizens/models/citizen-birth-filters';
import type {
  CommunicationAudience,
  CommunicationPart,
  CommunicationTemplateCatalog,
} from './contracts/communication-templates';

export const communicationTemplateCatalog: CommunicationTemplateCatalog = {
  fields: [
    { key: 'nome', label: 'Nome completo', example: 'Maria de Oliveira' },
    { key: 'primeiroNome', label: 'Primeiro nome', example: 'Maria' },
    { key: 'bairro', label: 'Bairro', example: 'Centro' },
    { key: 'telefone', label: 'Telefone principal', example: '(11) 99999-0000' },
    { key: 'email', label: 'E-mail principal', example: 'maria@example.com' },
    { key: 'nascimento', label: 'Data de nascimento', example: '15/06/1980' },
    { key: 'idade', label: 'Idade', example: '46' },
    { key: 'logradouro', label: 'Logradouro', example: 'Rua das Flores' },
    { key: 'numero', label: 'Número do endereço', example: '100' },
    { key: 'complemento', label: 'Complemento', example: 'Casa 2' },
    { key: 'cidade', label: 'Cidade', example: 'São Paulo' },
    { key: 'estado', label: 'Estado', example: 'SP' },
    { key: 'cep', label: 'CEP', example: '01000-000' },
    { key: 'referencia', label: 'Referência do endereço', example: 'Próximo à praça' },
    { key: 'profissao', label: 'Profissão', example: 'Professora' },
    { key: 'sexo', label: 'Sexo informado no cadastro', example: 'Feminino' },
    { key: 'cra', label: 'CRA', example: '123456' },
    { key: 'cpf', label: 'CPF', example: '000.000.000-00' },
    { key: 'rg', label: 'RG', example: '00.000.000-0' },
    { key: 'documentos', label: 'Documentos cadastrados', example: 'CPF: 000.000.000-00' },
    { key: 'categorias', label: 'Categorias', example: 'Atendimento' },
    {
      key: 'observacoes',
      label: 'Observação do cadastro',
      example: 'Prefere atendimento à tarde.',
    },
    { key: 'responsavel', label: 'Responsável pelo cadastro', example: 'Equipe do gabinete' },
    { key: 'indicadoPor', label: 'Indicado por', example: 'João de Oliveira' },
    { key: 'redesSociais', label: 'Redes sociais', example: 'https://example.com/perfil' },
    { key: 'dataCadastro', label: 'Data do cadastro', example: '01/12/2026' },
  ],
  mediaKinds: [
    { value: 'text', label: 'Texto e links' },
    { value: 'image', label: 'Foto' },
    { value: 'video', label: 'Vídeo' },
    { value: 'audio', label: 'Áudio' },
    { value: 'document', label: 'Documento' },
    { value: 'sticker', label: 'Figurinha WebP' },
    { value: 'location', label: 'Localização' },
    { value: 'contact', label: 'Contato' },
  ],
};

const textFields = (part: CommunicationPart): readonly string[] => {
  switch (part.kind) {
    case 'text':
      return [part.text];
    case 'location':
      return [part.name, part.address];
    case 'contact':
      return [part.name];
    default:
      return [part.caption];
  }
};
const supported = new Set(communicationTemplateCatalog.fields.map(({ key }) => key));
export function communicationPartsError(parts: readonly CommunicationPart[]): string {
  if (!parts.length || parts.length > 10) return 'Adicione entre 1 e 10 partes ao modelo.';
  const keys = new Set<string>();
  for (const part of parts) {
    if (!part.key || part.key.length > 80 || keys.has(part.key))
      return 'Revise a identificação das partes do modelo.';
    keys.add(part.key);
    for (const value of textFields(part)) {
      if (
        typeof value !== 'string' ||
        /\{\{|\}\}/u.test(
          value.replace(/\{\{([a-zA-Z]+)\}\}/gu, (_, key: string) =>
            supported.has(key) ? '' : `{{${key}}}`,
          ),
        )
      )
        return 'Use somente os campos de personalização disponíveis.';
    }
    if (part.kind === 'text') {
      if (!part.text.trim() || part.text.length > 4800)
        return 'Cada texto precisa ter entre 1 e 4.800 caracteres.';
    } else if (part.kind === 'location') {
      if (
        !Number.isFinite(part.latitude) ||
        !Number.isFinite(part.longitude) ||
        Math.abs(part.latitude) > 90 ||
        Math.abs(part.longitude) > 180 ||
        part.name.length > 120 ||
        part.address.length > 300
      )
        return 'Informe uma localização válida e revise o nome e endereço.';
    } else if (part.kind === 'contact') {
      if (!part.name.trim() || part.name.length > 120 || !/^\+?\d{10,15}$/u.test(part.phone))
        return 'Informe nome e telefone com código do país para o contato.';
    } else {
      if (
        !part.url ||
        !part.name ||
        part.size <= 0 ||
        part.size > 20 * 1024 * 1024 ||
        part.caption.length > 1024
      )
        return 'Anexe arquivos de até 20 MB, com legendas de até 1.024 caracteres.';
      if (['audio', 'sticker'].includes(part.kind) && part.caption.trim())
        return 'Áudios e figurinhas usam uma parte de texto separada, sem legenda.';
      if (part.kind === 'image' && !part.mimeType.startsWith('image/'))
        return 'Escolha uma imagem para a parte Foto.';
      if (part.kind === 'video' && !part.mimeType.startsWith('video/'))
        return 'Escolha um vídeo para a parte Vídeo.';
      if (part.kind === 'audio' && !part.mimeType.startsWith('audio/'))
        return 'Escolha um áudio para a parte Áudio.';
      if (part.kind === 'sticker' && part.mimeType !== 'image/webp')
        return 'Escolha um arquivo WebP para a figurinha.';
      if (
        part.voice &&
        (part.kind !== 'audio' || !['audio/ogg', 'audio/opus'].includes(part.mimeType))
      )
        return 'Mensagem de voz exige áudio OGG/Opus.';
    }
  }
  return '';
}

export function communicationAudienceError(audience: CommunicationAudience): string {
  if (!audience.label.trim() || audience.label.length > 120)
    return 'Dê um nome ao grupo de destinatários, com até 120 caracteres.';
  if (
    audience.kind === 'selected' &&
    (!audience.citizenIds.length ||
      audience.citizenIds.length > 10000 ||
      audience.citizenIds.some((id) => !id || id.length > 160))
  )
    return 'Selecione entre 1 e 10.000 munícipes.';
  return '';
}

function replacePart(
  part: CommunicationPart,
  replace: (text: string) => string | null,
): CommunicationPart | null {
  if (part.kind === 'text') {
    const text = replace(part.text);
    return text === null || text.length > 5000 ? null : { ...part, text };
  }
  if (part.kind === 'location') {
    const name = replace(part.name);
    const address = replace(part.address);
    return name === null || address === null || name.length > 120 || address.length > 300
      ? null
      : { ...part, name, address };
  }
  if (part.kind === 'contact') {
    const name = replace(part.name);
    return name === null || name.length > 120 ? null : { ...part, name };
  }
  const caption = replace(part.caption);
  return caption === null || caption.length > 1024 ? null : { ...part, caption };
}
export function renderCommunicationExample(
  parts: readonly CommunicationPart[],
  fields: CommunicationTemplateCatalog['fields'],
): readonly CommunicationPart[] {
  const values = new Map(fields.map(({ key, example }) => [key, example]));
  return parts.map(
    (part) =>
      replacePart(part, (text) =>
        text.replace(/\{\{([a-zA-Z]+)\}\}/gu, (whole, key: string) => values.get(key) ?? whole),
      ) ?? part,
  );
}
export function renderCommunicationParts(
  parts: readonly CommunicationPart[],
  person: CitizenDetail,
): readonly CommunicationPart[] | null {
  const address = person.addresses?.[0];
  const date = (value: string | null | undefined): string =>
    value ? value.slice(0, 10).split('-').reverse().join('/') : '';
  const personal = (label: string): string =>
    person.personalData?.find((item) => item.label === label)?.value ?? '';
  const today = currentCitizenCalendarDate();
  let age = '';
  if (person.birthDate) {
    const [year, month, day] = person.birthDate.slice(0, 10).split('-').map(Number);
    const [currentYear, currentMonth, currentDay] = today.split('-').map(Number);
    age = String(
      currentYear -
        year -
        (currentMonth < month || (currentMonth === month && currentDay < day) ? 1 : 0),
    );
  }
  const values: Readonly<Record<string, string>> = {
    nome: person.name,
    primeiroNome: person.name.trim().split(/\s+/u)[0] ?? '',
    bairro: person.neighborhood,
    telefone: person.phones?.[0]?.number ?? person.phone ?? '',
    email: person.emails?.[0]?.address ?? '',
    nascimento: date(person.birthDate),
    idade: age,
    logradouro: address?.street ?? person.address?.street ?? '',
    numero: address?.number ?? '',
    complemento: address?.complement ?? person.address?.complement ?? '',
    cidade: address?.city ?? person.address?.city ?? '',
    estado: address?.state ?? person.address?.state ?? '',
    cep: address?.postalCode ?? person.address?.postalCode ?? '',
    referencia: address?.reference ?? person.address?.reference ?? '',
    profissao: personal('Profissão'),
    sexo: personal('Sexo'),
    cra: person.cra ?? '',
    cpf: person.documents?.find((item) => item.type === 'cpf')?.value ?? '',
    rg: person.documents?.find((item) => item.type === 'rg')?.value ?? '',
    documentos:
      person.documents
        ?.map((item) => `${item.name || item.type.toUpperCase()}: ${item.value}`)
        .join('; ') ?? '',
    categorias: person.categories?.join(', ') ?? '',
    observacoes: person.observations ?? '',
    responsavel: person.responsible ?? '',
    indicadoPor: personal('Indicado por'),
    redesSociais: person.socialLinks?.map((item) => item.url).join('\n') ?? '',
    dataCadastro: date(person.registeredAt),
  };
  const result: CommunicationPart[] = [];
  for (const part of parts) {
    const rendered = replacePart(part, (text) => {
      let missing = false;
      const result = text.replace(/\{\{([a-zA-Z]+)\}\}/gu, (_, key: string) => {
        const value = values[key];
        if (!value?.trim()) missing = true;
        return value ?? '';
      });
      return missing || /\{\{|\}\}/u.test(result) ? null : result;
    });
    if (!rendered) return null;
    result.push(rendered);
  }
  return result;
}
