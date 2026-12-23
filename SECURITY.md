# Segurança

## Como relatar uma falha

Escreva para **suporte@orvya.net** com o assunto "Segurança". Não abra issue nem pull request com o relato: este repositório é público, e a descrição ficaria visível antes da correção.

Inclua, se possível:

- a tela, a rota ou o arquivo em que a falha aparece;
- os passos para reproduzir, com dados fictícios;
- o que alguém conseguiria ver ou fazer com ela;
- a versão do Orvya e como prefere receber a resposta.

Não mande dados reais de escritórios, clientes ou processos, nem senhas ou chaves.

## Ao testar

- Use uma instalação sua, com os dados de demonstração (veja o [README](README.md)), ou uma conta sua.
- Não acesse, altere nem apague dados de outras pessoas. Se chegar a um por acidente, pare e conte no relato.
- Não faça teste de carga, envio em massa nem engenharia social, e não teste serviços de terceiros, como tribunais e provedores de pagamento.

## Versões com correção

As correções entram na versão mais recente. Instalações próprias devem acompanhar as [notas de versão](CHANGELOG.md).

## Para quem contribui

Segredo não entra no repositório: `.env` e as cópias dele ficam fora do Git, e o `.env.example` só tem nomes e explicações. Se uma chave for enviada por engano, avise e troque a chave: apagar o arquivo não basta, porque ela continua no histórico.
