-- CreateIndex
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");

-- CreateIndex
CREATE INDEX "TeamMember_tenantId_userId_idx" ON "TeamMember"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "ContactNotification_tenantId_contactId_idx" ON "ContactNotification"("tenantId", "contactId");

-- CreateIndex
CREATE INDEX "MatterParty_tenantId_matterId_idx" ON "MatterParty"("tenantId", "matterId");

-- CreateIndex
CREATE INDEX "Movement_tenantId_occurredAt_idx" ON "Movement"("tenantId", "occurredAt");

-- CreateIndex
CREATE INDEX "Consultation_tenantId_lastNoteAt_createdAt_idx" ON "Consultation"("tenantId", "lastNoteAt", "createdAt");

-- CreateIndex
CREATE INDEX "ConsultationNote_tenantId_consultationId_occurredAt_idx" ON "ConsultationNote"("tenantId", "consultationId", "occurredAt");

-- CreateIndex
CREATE INDEX "TaskList_tenantId_ownerId_idx" ON "TaskList"("tenantId", "ownerId");

-- CreateIndex
CREATE INDEX "Activity_tenantId_responsibleId_status_completedAt_idx" ON "Activity"("tenantId", "responsibleId", "status", "completedAt");

-- CreateIndex
CREATE INDEX "Activity_tenantId_matterId_idx" ON "Activity"("tenantId", "matterId");

-- CreateIndex
CREATE INDEX "Checklist_tenantId_activityId_idx" ON "Checklist"("tenantId", "activityId");

-- CreateIndex
CREATE INDEX "Comment_tenantId_activityId_createdAt_idx" ON "Comment"("tenantId", "activityId", "createdAt");

-- CreateIndex
CREATE INDEX "Document_tenantId_createdAt_id_idx" ON "Document"("tenantId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Document_tenantId_matterId_idx" ON "Document"("tenantId", "matterId");

-- CreateIndex
CREATE INDEX "Honorary_tenantId_matterId_idx" ON "Honorary"("tenantId", "matterId");

-- CreateIndex
CREATE INDEX "Expense_tenantId_matterId_idx" ON "Expense"("tenantId", "matterId");

-- CreateIndex
CREATE INDEX "Timesheet_tenantId_matterId_idx" ON "Timesheet"("tenantId", "matterId");

-- CreateIndex
CREATE INDEX "PublicationSearch_tenantId_isActive_idx" ON "PublicationSearch"("tenantId", "isActive");

-- CreateIndex
CREATE INDEX "LawsuitMonitor_tenantId_idx" ON "LawsuitMonitor"("tenantId");
