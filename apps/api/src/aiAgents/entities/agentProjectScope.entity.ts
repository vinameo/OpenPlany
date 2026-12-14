import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { ProjectRole } from '@repo/contracts';

@Entity({ name: 'agent_project_scopes' })
export class AgentProjectScope {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'workspace_id', type: 'uuid' })
  workspaceId!: string;

  @Column({ name: 'project_id', type: 'uuid' })
  projectId!: string;

  @Column({ name: 'agent_user_id', type: 'uuid' })
  agentUserId!: string;

  @Column({ name: 'owner_user_id', type: 'uuid' })
  ownerUserId!: string;

  @Column({ name: 'scoped_role', type: 'varchar', length: 20 })
  scopedRole!: ProjectRole;

  @Column({ name: 'is_enabled', type: 'boolean', default: true })
  isEnabled!: boolean;

  @Column({ name: 'blocked_at', type: 'timestamptz', nullable: true })
  blockedAt!: Date | null;

  @Column({ name: 'blocked_by_id', type: 'uuid', nullable: true })
  blockedById!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
