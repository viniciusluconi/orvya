import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { PublicLayout } from '@/layouts/PublicLayout';
import { useMe } from '@/lib/auth';

export function DeletionInfo() {
  return <PublicLayout><section className="grid gap-4">
    <h1>Excluir minha conta do Orvya</h1>
    <p>Você pode solicitar a exclusão pelo navegador. Entre com a conta que deseja excluir para verificar os escritórios vinculados e confirmar o pedido.</p>
    <p>A exclusão encerra o acesso pessoal. Os processos, documentos e registros compartilhados continuam sob a responsabilidade do escritório.</p>
    <Link to="/app/conta/exclusao">Acessar minha conta e solicitar exclusão</Link>
    <p>Se perdeu o acesso, escreva para <a href="mailto:suporte@orvya.net?subject=Exclus%C3%A3o%20de%20conta">suporte@orvya.net</a> usando o e-mail cadastrado.</p>
  </section></PublicLayout>;
}

type Preview = {mode: 'IMMEDIATE' | 'REQUEST' | 'BLOCKED'; requiresPassword: boolean; reasons: {message: string}[]; ownedOffices: {id: string; name: string}[]};

export function DeleteAccount() {
  const me = useMe();
  const [proof, setProof] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const preview = useQuery({queryKey: ['me', 'accountDeletion', me.user.id], queryFn: ({signal}) => api.get<Preview>('/me/account-deletion', undefined, {signal}), enabled: !me.impersonation});
  const submit = useMutation({mutationFn: () => api.post<{status: string}>('/me/account-deletion', preview.data?.requiresPassword ? {password: proof} : {confirmEmail: proof}),
    onSuccess: () => setProof('')});
  const data = preview.data;
  return <PublicLayout><section className="grid gap-4">
    <h1>Excluir minha conta</h1>
    {me.impersonation ? <p>Encerre a sessão de suporte para gerenciar sua própria conta.</p> :
      submit.isSuccess ? <p role="status">{submit.data.status === 'DELETED' ? 'Sua conta foi excluída.' : 'Pedido registrado. O suporte entrará em contato por e-mail.'}</p> :
      preview.isError ? <><p role="alert">{errorMessage(preview.error)}</p><Button onClick={() => void preview.refetch()}>Tentar novamente</Button></> :
      !data ? <p role="status">Consultando vínculos…</p> : <>
        <p>{me.user.email}</p>
        {data.reasons.map(r => <p key={r.message}>{r.message}</p>)}
        {data.ownedOffices.map(o => <p key={o.id}>{o.name}</p>)}
        {data.mode !== 'BLOCKED' && <form className="grid gap-4" onSubmit={e => {e.preventDefault(); if (confirmed && proof && !submit.isPending) submit.mutate();}}>
          <p>{data.mode === 'REQUEST' ? 'O suporte confirmará o destino dos dados do escritório e concluirá o pedido em até 15 dias.' : 'A confirmação exclui a conta e encerra suas sessões. As responsabilidades e os dados compartilhados permanecem com o escritório.'}</p>
          <label>{data.requiresPassword ? 'Senha atual' : 'Confirme seu e-mail'}<input className="block w-full" type={data.requiresPassword ? 'password' : 'email'} autoComplete={data.requiresPassword ? 'current-password' : 'email'} value={proof} onChange={e => setProof(e.target.value)} required /></label>
          <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> Confirmo o pedido de exclusão desta conta.</label>
          {submit.isError && <p role="alert">{errorMessage(submit.error)}</p>}
          <Button type="submit" disabled={!confirmed || !proof || submit.isPending}>{data.mode === 'REQUEST' ? 'Solicitar exclusão' : 'Excluir conta'}</Button>
        </form>}
      </>}
    <Link to="/login">Voltar ao acesso</Link>
  </section></PublicLayout>;
}
