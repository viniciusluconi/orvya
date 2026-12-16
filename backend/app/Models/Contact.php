<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Contact". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $kind
 * @property bool $isClient
 * @property string $name
 * @property string|null $nickname
 * @property string|null $code
 * @property string|null $photoKey
 * @property string|null $origin
 * @property string|null $treatment
 * @property \Illuminate\Support\Carbon|null $birthDate
 * @property \Illuminate\Support\Carbon|null $deathDate
 * @property bool $isDeceased
 * @property string|null $gender
 * @property string|null $maritalStatus
 * @property string|null $profession
 * @property string|null $company
 * @property string|null $economicActivity
 * @property string|null $fatherName
 * @property string|null $motherName
 * @property string|null $birthplaceCity
 * @property string|null $birthplaceCountry
 * @property string|null $nationality
 * @property string|null $contactPerson
 * @property string|null $contactRole
 * @property bool $simplesNacional
 * @property string|null $comments
 * @property mixed $phones
 * @property mixed $emails
 * @property mixed $websites
 * @property mixed $addresses
 * @property mixed $documents
 * @property mixed|null $bankAccount
 * @property string $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 * @property \Illuminate\Support\Carbon|null $messagesOptOutAt
 * @property array $tagIds
 */
class Contact extends Model
{
    protected $table = 'Contact';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'isClient' => 'boolean',
        'birthDate' => 'date',
        'deathDate' => 'date',
        'isDeceased' => 'boolean',
        'simplesNacional' => 'boolean',
        'phones' => JsonValue::class,
        'emails' => JsonValue::class,
        'websites' => JsonValue::class,
        'addresses' => JsonValue::class,
        'documents' => JsonValue::class,
        'bankAccount' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'deletedAt' => 'datetime',
        'messagesOptOutAt' => 'datetime',
        'tagIds' => PgArray::class,
    ];

    public function debtCalculations(): HasMany
    {
        return $this->hasMany(DebtCalculation::class, 'contactId', 'id');
    }

    public function rgpsCalculations(): HasMany
    {
        return $this->hasMany(RgpsCalculation::class, 'contactId', 'id');
    }

    public function parties(): HasMany
    {
        return $this->hasMany(MatterParty::class, 'contactId', 'id');
    }

    public function notifications(): HasMany
    {
        return $this->hasMany(ContactNotification::class, 'contactId', 'id');
    }

    public function messages(): HasMany
    {
        return $this->hasMany(ContactMessage::class, 'contactId', 'id');
    }

    public function honoraries(): HasMany
    {
        return $this->hasMany(Honorary::class, 'clientId', 'id');
    }

    public function expenses(): HasMany
    {
        return $this->hasMany(Expense::class, 'clientId', 'id');
    }

    public function bills(): HasMany
    {
        return $this->hasMany(Bill::class, 'clientId', 'id');
    }

    public function entries(): HasMany
    {
        return $this->hasMany(FinancialEntry::class, 'counterpartId', 'id');
    }

    public function odsignEnvelopes(): HasMany
    {
        return $this->hasMany(OdsignEnvelope::class, 'contactId', 'id');
    }
}
