import { useNavigate } from 'react-router-dom';
import { Button, EmptyState, Icon, PageHeader } from '@orvya/ui';

/** ODSign sem conta conectada: administradores seguem para a conexão; os demais sabem a quem pedir. */
export function NotConnected({ canManage }: { canManage: boolean }) {
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title="ODSign" subtitle="Assinatura eletrônica de documentos com validade jurídica, pela conta ODSign do escritório." />
      <EmptyState
        illustration="integrations"
        title="Conecte a conta ODSign do escritório"
        description={
          canManage
            ? 'Com o token da API do ODSign, a equipe envia documentos para assinatura pelo Orvya, com todas as formas de envio e de autenticação, acompanha cada destinatário, baixa o documento assinado e vincula os envelopes aos contatos e processos.'
            : 'Um administrador do escritório precisa conectar a conta ODSign em Configurações › Integrações. Depois disso, você envia e acompanha os envelopes por aqui.'
        }
        action={canManage ? <Button icon={<Icon name="key" />} onClick={() => navigate('/app/odsign/settings')}>Conectar o ODSign</Button> : undefined}
        learnMore={<a href="https://docs.odsign.com.br/integracoes" target="_blank" rel="noopener noreferrer">Como funciona a integração (central de ajuda do ODSign)</a>}
      />
    </>
  );
}
