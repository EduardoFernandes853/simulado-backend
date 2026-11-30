import { normalizarNome } from '../../domain/gestao/taxonomia';
import { ErroHttp } from '../../middleware/erros';
import { prisma } from '../../prisma';
import { auditar } from './auditoria';

export async function listarTaxonomia() {
  const disciplinas = await prisma.disciplina.findMany({
    orderBy: { nome: 'asc' },
    include: { topicos: { orderBy: { nome: 'asc' }, include: { _count: { select: { questoes: true } } } } },
  });
  return disciplinas.map((d) => ({
    id: d.id,
    nome: d.nome,
    topicos: d.topicos.map((t) => ({ id: t.id, nome: t.nome, totalQuestoes: t._count.questoes })),
  }));
}

export const criarDisciplina = (nome: string, atorId: string) =>
  prisma.$transaction(async (tx) => {
    const d = await tx.disciplina.create({ data: { nome: normalizarNome(nome) } });
    await auditar(tx, atorId, 'DISCIPLINA_CRIADA', 'disciplina', d.id, { nome: d.nome });
    return { id: d.id, nome: d.nome };
  });

export const renomearDisciplina = (id: string, nome: string, atorId: string) =>
  prisma.$transaction(async (tx) => {
    const antes = await tx.disciplina.findUnique({ where: { id } });
    if (!antes) throw new ErroHttp(404, 'Disciplina não encontrada.');
    const d = await tx.disciplina.update({ where: { id }, data: { nome: normalizarNome(nome) } });
    await auditar(tx, atorId, 'DISCIPLINA_RENOMEADA', 'disciplina', id, { antes: antes.nome, depois: d.nome });
    return { id: d.id, nome: d.nome };
  });

export const excluirDisciplina = (id: string, atorId: string) =>
  prisma.$transaction(async (tx) => {
    const d = await tx.disciplina.findUnique({ where: { id }, include: { _count: { select: { topicos: true } } } });
    if (!d) throw new ErroHttp(404, 'Disciplina não encontrada.');
    if (d._count.topicos > 0) {
      throw new ErroHttp(409, 'A disciplina ainda tem tópicos. Exclua ou esvazie os tópicos primeiro.', 'EM_USO');
    }
    await tx.disciplina.delete({ where: { id } });
    await auditar(tx, atorId, 'DISCIPLINA_EXCLUIDA', 'disciplina', id, { nome: d.nome });
  });

export const criarTopico = (disciplinaId: string, nome: string, atorId: string) =>
  prisma.$transaction(async (tx) => {
    if (!(await tx.disciplina.findUnique({ where: { id: disciplinaId } }))) {
      throw new ErroHttp(404, 'Disciplina não encontrada.');
    }
    const t = await tx.topico.create({ data: { disciplinaId, nome: normalizarNome(nome) } });
    await auditar(tx, atorId, 'TOPICO_CRIADO', 'topico', t.id, { nome: t.nome, disciplinaId });
    return { id: t.id, nome: t.nome };
  });

export const renomearTopico = (id: string, nome: string, atorId: string) =>
  prisma.$transaction(async (tx) => {
    const antes = await tx.topico.findUnique({ where: { id } });
    if (!antes) throw new ErroHttp(404, 'Tópico não encontrado.');
    const t = await tx.topico.update({ where: { id }, data: { nome: normalizarNome(nome) } });
    await auditar(tx, atorId, 'TOPICO_RENOMEADO', 'topico', id, { antes: antes.nome, depois: t.nome });
    return { id: t.id, nome: t.nome };
  });

export const excluirTopico = (id: string, atorId: string) =>
  prisma.$transaction(async (tx) => {
    const t = await tx.topico.findUnique({ where: { id }, include: { _count: { select: { questoes: true } } } });
    if (!t) throw new ErroHttp(404, 'Tópico não encontrado.');
    if (t._count.questoes > 0) {
      throw new ErroHttp(
        409,
        'O tópico tem questões (inclusive arquivadas). Mova-as para outro tópico antes de excluir.',
        'EM_USO',
      );
    }
    await tx.topico.delete({ where: { id } });
    await auditar(tx, atorId, 'TOPICO_EXCLUIDO', 'topico', id, { nome: t.nome });
  });