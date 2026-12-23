# Integração da CLI do Superadmin com o bash (docs/modulos/cli.md). O agente a carrega no primeiro prompt, depois dos arquivos
# de entrada do root, e ela só acrescenta marcas invisíveis à saída, que a tela lê para mostrar onde cada comando começa e
# termina, se deu certo e em que pasta (OSC 133, 633 e 7, as do VS Code, do iTerm2 e do Windows Terminal). O prompt, os
# atalhos e o histórico do root ficam como são; o histórico só passa a ser gravado a cada comando, e não na saída.

if [ -n "${BASH_VERSION-}" ] && [ -z "${__orvya_mark-}" ] && [ -n "${ORVYA_CLI_MARK-}" ]; then
    # A chave vai em cada texto de comando: a saída de um programa não consegue se passar por um comando digitado.
    __orvya_mark=$ORVYA_CLI_MARK
    unset ORVYA_CLI_MARK
    __orvya_ran= __orvya_blank=' ' __orvya_last=

    __orvya_command() {
        local text
        text=$(HISTTIMEFORMAT= builtin history 1)
        # O que o histórico não guarda (começa com espaço, repete o anterior) vai sem texto: a tela o lê do que foi digitado.
        [ "$text" != "$__orvya_last" ] || text='0  '
        [[ $text =~ ^\ *[0-9]+[\ *]\ (.*)$ ]] || [[ $text =~ ^\ *[0-9]+\*?\ *(.*)$ ]] || return
        text=${BASH_REMATCH[1]:0:4000}
        text=${text//\\/\\\\}
        text=${text//$'\n'/\\x0a}
        text=${text//;/\\x3b}
        builtin printf '\e]633;E;%s;%s\a\e]133;C\a' "${text//[$'\001'-$'\037']/ }" "$__orvya_mark"
    }

    __orvya_before() {
        local code=$?
        if [ -n "$__orvya_ran" ]; then
            builtin printf '\e]133;D;%s\a' "$code"
            __orvya_ran=
        fi
        builtin history -a
        __orvya_last=$(HISTTIMEFORMAT= builtin history 1)
        return "$code"
    }

    __orvya_after() {
        local code=$? folder i char LC_ALL=C
        for ((i = 0; i < ${#PWD}; i++)); do
            char=${PWD:i:1}
            case $char in
                [a-zA-Z0-9/._~-]) folder+=$char ;;
                *) builtin printf -v char '%d' "'$char"; builtin printf -v char '%%%02X' "$((char & 255))"; folder+=$char ;;
            esac
        done
        builtin printf '\e]7;file://%s%s\a' "$HOSTNAME" "$folder"
        [[ $PS1 == *'133;A'* ]] || PS1='\[\e]133;A\a\]'$PS1'\[\e]133;B\a\]'
        return "$code"
    }

    # O que os arquivos do root puseram no PROMPT_COMMAND continua valendo, entre as nossas duas partes.
    __orvya_rest=()
    for __orvya_item in "${PROMPT_COMMAND[@]}"; do
        __orvya_item=${__orvya_item//'. "'*'/shell.bash"'/:}
        [[ $__orvya_item =~ ^[:\;[:space:]]*$ ]] || __orvya_rest+=("$__orvya_item")
    done
    unset PROMPT_COMMAND
    PROMPT_COMMAND=(__orvya_before "${__orvya_rest[@]}" __orvya_after)
    unset __orvya_rest __orvya_item
    # O PS0 sai entre o Enter e a execução. A conta no fim roda neste shell e diz ao próximo prompt que houve um comando.
    __orvya_last=$(HISTTIMEFORMAT= builtin history 1)
    PS0=${PS0-}'$(__orvya_command)${__orvya_blank:$((__orvya_ran=1)):0}'
    __orvya_after
fi
