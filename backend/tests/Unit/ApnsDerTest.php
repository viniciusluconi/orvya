<?php

namespace Tests\Unit;

use App\Modules\Alerts\ApnsClient;
use PHPUnit\Framework\TestCase;
use RuntimeException;

/** Assinatura ECDSA do OpenSSL (DER) no formato r‖s do JWT ES256 do APNs. */
class ApnsDerTest extends TestCase
{
    /** O inverso, para conferir a assinatura com `openssl_verify`. */
    public static function rawToDer(string $raw): string
    {
        $int = static function (string $bytes): string {
            $bytes = ltrim($bytes, "\x00");
            if ($bytes === '' || ord($bytes[0]) & 0x80) {
                $bytes = "\x00".$bytes;
            }

            return "\x02".chr(strlen($bytes)).$bytes;
        };
        $body = $int(substr($raw, 0, 32)).$int(substr($raw, 32, 32));

        return "\x30".chr(strlen($body)).$body;
    }

    public function test_assinaturas_reais_viram_64_bytes_que_conferem(): void
    {
        $key = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        $public = openssl_pkey_get_details($key)['key'];
        // Várias assinaturas: r ou s com o bit alto ligado ganham o zero de sinal no DER (33 bytes), e às vezes saem curtos.
        for ($i = 0; $i < 64; $i++) {
            $data = "mensagem $i";
            openssl_sign($data, $der, $key, OPENSSL_ALGO_SHA256);
            $raw = ApnsClient::derToRaw($der);
            $this->assertSame(64, strlen($raw));
            $this->assertSame(1, openssl_verify($data, self::rawToDer($raw), $public, OPENSSL_ALGO_SHA256));
        }
    }

    public function test_zero_de_sinal_sai_e_inteiro_curto_e_completado_a_esquerda(): void
    {
        $r = "\x00".str_repeat("\xFF", 32);  // 33 bytes com o zero de sinal
        $s = str_repeat("\x01", 30);          // 30 bytes: completa com dois zeros
        $der = "\x30".chr(2 + 33 + 2 + 30)."\x02\x21".$r."\x02\x1E".$s;
        $this->assertSame(str_repeat("\xFF", 32)."\x00\x00".str_repeat("\x01", 30), ApnsClient::derToRaw($der));
    }

    public function test_der_invalido_lanca_erro(): void
    {
        $this->expectException(RuntimeException::class);
        ApnsClient::derToRaw("\x31\x02\x02\x00");
    }
}
