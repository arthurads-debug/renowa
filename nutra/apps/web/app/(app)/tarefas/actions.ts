'use server';
import { createTask, setTaskStatus } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

export async function createTaskAction(_: ActionState, f: FormData) {
  return act((tx, c) => createTask(tx, c.org.organizationId, fields(f)), 'Tarefa criada.', ['/tarefas']);
}
export async function taskStatusAction(_: ActionState, f: FormData) {
  return act((tx, c) => setTaskStatus(tx, c.org.organizationId, fields(f)), 'Tarefa atualizada.', ['/tarefas']);
}
