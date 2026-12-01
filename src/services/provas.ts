type RevisoesMap = Map<string, boolean>;

export async function listarSimuladosDoAluno(_alunoId: string): Promise<any[]> {
  throw new Error('não implementado');
}

export async function iniciarTentativa(
  _alunoId: string,
  _simuladoId: string,
): Promise<{ retomada: boolean; resposta: any }> {
  throw new Error('não implementado');
}

export async function revisaoDisponivel(_alunoId: string, _simuladoId: string): Promise<boolean> {
  throw new Error('não implementado');
}

export async function revisoesDisponiveis(_alunoId: string, _tentativas: any[]): Promise<RevisoesMap> {
  throw new Error('não implementado');
}
