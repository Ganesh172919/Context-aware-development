/**
 * IaC Blueprint — Infrastructure as Code template generator.
 *
 * Generates Terraform HCL configurations for ContextOS deployment:
 *   - AWS ECS / EKS cluster setup
 *   - RDS PostgreSQL instance
 *   - ElastiCache Redis
 *   - S3 storage buckets
 *   - CloudFront CDN distribution
 *   - VPC with public/private subnets
 *   - IAM roles and policies
 *   - CloudWatch monitoring
 *
 * Usage:
 *   const iac = new IacBlueprint({ provider: 'aws', region: 'us-east-1' });
 *   const tf = iac.generateAll();
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('iac-blueprint');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CloudProvider = 'aws' | 'gcp' | 'azure';
export type Environment = 'development' | 'staging' | 'production';

export interface IacConfig {
  provider?: CloudProvider;
  region?: string;
  environment?: Environment;
  projectName?: string;
  dbInstanceClass?: string;
  cacheNodeType?: string;
  enableCdn?: boolean;
  enableMonitoring?: boolean;
}

export interface TerraformBlock {
  name: string;
  description: string;
  hcl: string;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<IacConfig> = {
  provider: 'aws',
  region: 'us-east-1',
  environment: 'production',
  projectName: 'contextos',
  dbInstanceClass: 'db.t3.medium',
  cacheNodeType: 'cache.t3.micro',
  enableCdn: true,
  enableMonitoring: true,
};

// ---------------------------------------------------------------------------
// IaC Blueprint implementation
// ---------------------------------------------------------------------------

export class IacBlueprint {
  private readonly config: Required<IacConfig>;

  constructor(config?: IacConfig) {
    this.config = {
      provider: config?.provider ?? DEFAULT_CONFIG.provider,
      region: config?.region ?? DEFAULT_CONFIG.region,
      environment: config?.environment ?? DEFAULT_CONFIG.environment,
      projectName: config?.projectName ?? DEFAULT_CONFIG.projectName,
      dbInstanceClass: config?.dbInstanceClass ?? DEFAULT_CONFIG.dbInstanceClass,
      cacheNodeType: config?.cacheNodeType ?? DEFAULT_CONFIG.cacheNodeType,
      enableCdn: config?.enableCdn ?? DEFAULT_CONFIG.enableCdn,
      enableMonitoring: config?.enableMonitoring ?? DEFAULT_CONFIG.enableMonitoring,
    };
    log.info('IaC blueprint initialized', { provider: this.config.provider, region: this.config.region });
  }

  generateAll(): TerraformBlock[] {
    const blocks: TerraformBlock[] = [
      this.generateProvider(),
      this.generateVpc(),
      this.generateRds(),
      this.generateRedis(),
      this.generateS3(),
      this.generateEcs(),
    ];
    if (this.config.enableCdn) blocks.push(this.generateCdn());
    if (this.config.enableMonitoring) blocks.push(this.generateMonitoring());
    blocks.push(this.generateOutputs());
    return blocks;
  }

  generateProvider(): TerraformBlock {
    const p = this.config;
    return {
      name: 'provider',
      description: 'Terraform provider and backend configuration',
      hcl: `terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
  backend "s3" {
    bucket = "${p.projectName}-terraform-state"
    key    = "${p.environment}/terraform.tfstate"
    region = "${p.region}"
    encrypt = true
  }
}

provider "aws" {
  region = "${p.region}"
  default_tags {
    tags = {
      Project     = "${p.projectName}"
      Environment = "${p.environment}"
      ManagedBy   = "terraform"
    }
  }
}

variable "environment" {
  default = "${p.environment}"
}`,
    };
  }

  generateVpc(): TerraformBlock {
    const p = this.config;
    return {
      name: 'vpc',
      description: 'VPC with public and private subnets',
      hcl: `module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 5.0"

  name = "${p.projectName}-${p.environment}-vpc"
  cidr = "10.0.0.0/16"

  azs             = ["${p.region}a", "${p.region}b", "${p.region}c"]
  private_subnets = ["10.0.1.0/24", "10.0.2.0/24", "10.0.3.0/24"]
  public_subnets  = ["10.0.101.0/24", "10.0.102.0/24", "10.0.103.0/24"]

  enable_nat_gateway   = true
  single_nat_gateway   = ${p.environment === 'production' ? 'false' : 'true'}
  enable_dns_hostnames = true
  enable_dns_support   = true
}`,
    };
  }

  generateRds(): TerraformBlock {
    const p = this.config;
    return {
      name: 'rds',
      description: 'PostgreSQL database instance',
      hcl: `resource "aws_db_instance" "main" {
  identifier     = "${p.projectName}-${p.environment}-db"
  engine         = "postgres"
  engine_version = "15.4"
  instance_class = "${p.dbInstanceClass}"

  allocated_storage     = ${p.environment === 'production' ? 100 : 20}
  max_allocated_storage = ${p.environment === 'production' ? 500 : 50}
  storage_encrypted     = true

  db_name  = "${p.projectName.replace(/-/g, '_')}"
  username = "${p.projectName}_admin"
  manage_master_user_password = true

  multi_az               = ${p.environment === 'production'}
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]

  backup_retention_period = ${p.environment === 'production' ? 30 : 7}
  deletion_protection     = ${p.environment === 'production'}
  skip_final_snapshot     = ${p.environment !== 'production'}

  performance_insights_enabled = ${p.environment === 'production'}
}

resource "aws_db_subnet_group" "main" {
  name       = "${p.projectName}-${p.environment}-db-subnet"
  subnet_ids = module.vpc.private_subnets
}

resource "aws_security_group" "db" {
  name_prefix = "${p.projectName}-db-"
  vpc_id      = module.vpc.vpc_id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
}`,
    };
  }

  generateRedis(): TerraformBlock {
    const p = this.config;
    return {
      name: 'redis',
      description: 'ElastiCache Redis cluster',
      hcl: `resource "aws_elasticache_replication_group" "main" {
  replication_group_id = "${p.projectName}-${p.environment}-redis"
  description          = "${p.projectName} Redis cluster"

  node_type            = "${p.cacheNodeType}"
  num_cache_clusters   = ${p.environment === 'production' ? 3 : 1}
  port                 = 6379

  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  automatic_failover_enabled = ${p.environment === 'production'}

  subnet_group_name  = aws_elasticache_subnet_group.main.name
  security_group_ids = [aws_security_group.redis.id]

  snapshot_retention_limit = ${p.environment === 'production' ? 7 : 1}
}

resource "aws_elasticache_subnet_group" "main" {
  name       = "${p.projectName}-${p.environment}-redis-subnet"
  subnet_ids = module.vpc.private_subnets
}

resource "aws_security_group" "redis" {
  name_prefix = "${p.projectName}-redis-"
  vpc_id      = module.vpc.vpc_id

  ingress {
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
}`,
    };
  }

  generateS3(): TerraformBlock {
    const p = this.config;
    return {
      name: 's3',
      description: 'S3 storage buckets',
      hcl: `resource "aws_s3_bucket" "assets" {
  bucket = "${p.projectName}-${p.environment}-assets"
}

resource "aws_s3_bucket_versioning" "assets" {
  bucket = aws_s3_bucket.assets.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "assets" {
  bucket = aws_s3_bucket.assets.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_public_access_block" "assets" {
  bucket                  = aws_s3_bucket.assets.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}`,
    };
  }

  generateEcs(): TerraformBlock {
    const p = this.config;
    return {
      name: 'ecs',
      description: 'ECS Fargate cluster and service',
      hcl: `resource "aws_ecs_cluster" "main" {
  name = "${p.projectName}-${p.environment}"

  setting {
    name  = "containerInsights"
    value = "${p.enableMonitoring ? 'enabled' : 'disabled'}"
  }
}

resource "aws_security_group" "app" {
  name_prefix = "${p.projectName}-app-"
  vpc_id      = module.vpc.vpc_id

  ingress {
    from_port   = 3000
    to_port     = 3000
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/16"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_ecs_service" "api" {
  name            = "${p.projectName}-api"
  cluster         = aws_ecs_cluster.main.id
  desired_count   = ${p.environment === 'production' ? 3 : 1}
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = module.vpc.private_subnets
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }
}`,
    };
  }

  generateCdn(): TerraformBlock {
    const p = this.config;
    return {
      name: 'cdn',
      description: 'CloudFront CDN distribution',
      hcl: `resource "aws_cloudfront_distribution" "main" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "${p.projectName} ${p.environment} CDN"
  default_root_object = "index.html"
  price_class         = "${p.environment === 'production' ? 'PriceClass_All' : 'PriceClass_100'}"

  origin {
    domain_name = aws_s3_bucket.assets.bucket_regional_domain_name
    origin_id   = "s3-assets"

    s3_origin_config {
      origin_access_identity = aws_cloudfront_origin_access_identity.main.cloudfront_access_identity_path
    }
  }

  default_cache_behavior {
    allowed_methods  = ["GET", "HEAD", "OPTIONS"]
    cached_methods   = ["GET", "HEAD"]
    target_origin_id = "s3-assets"
    compress         = true

    forwarded_values {
      query_string = false
      cookies { forward = "none" }
    }

    viewer_protocol_policy = "redirect-to-https"
    min_ttl                = 0
    default_ttl            = 3600
    max_ttl                = 86400
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }

  viewer_certificate { cloudfront_default_certificate = true }
}

resource "aws_cloudfront_origin_access_identity" "main" {
  comment = "${p.projectName} OAI"
}`,
    };
  }

  generateMonitoring(): TerraformBlock {
    const p = this.config;
    return {
      name: 'monitoring',
      description: 'CloudWatch alarms and dashboards',
      hcl: `resource "aws_cloudwatch_metric_alarm" "cpu_high" {
  alarm_name          = "${p.projectName}-${p.environment}-cpu-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  metric_name         = "CPUUtilization"
  namespace           = "AWS/ECS"
  period              = 300
  statistic           = "Average"
  threshold           = 80
  alarm_description   = "CPU utilization above 80%"

  dimensions = {
    ClusterName = aws_ecs_cluster.main.name
    ServiceName = aws_ecs_service.api.name
  }
}

resource "aws_cloudwatch_metric_alarm" "memory_high" {
  alarm_name          = "${p.projectName}-${p.environment}-memory-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  metric_name         = "MemoryUtilization"
  namespace           = "AWS/ECS"
  period              = 300
  statistic           = "Average"
  threshold           = 85
  alarm_description   = "Memory utilization above 85%"

  dimensions = {
    ClusterName = aws_ecs_cluster.main.name
    ServiceName = aws_ecs_service.api.name
  }
}`,
    };
  }

  generateOutputs(): TerraformBlock {
    return {
      name: 'outputs',
      description: 'Terraform output values',
      hcl: `output "vpc_id" { value = module.vpc.vpc_id }
output "db_endpoint" { value = aws_db_instance.main.endpoint }
output "redis_endpoint" { value = aws_elasticache_replication_group.main.primary_endpoint_address }
output "ecs_cluster" { value = aws_ecs_cluster.main.name }
output "s3_bucket" { value = aws_s3_bucket.assets.bucket }`,
    };
  }

  /**
   * Generate all blocks as combined HCL.
   */
  toCombinedHcl(): string {
    return this.generateAll()
      .map((b) => `# === ${b.name}: ${b.description} ===\n\n${b.hcl}`)
      .join('\n\n');
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: IacBlueprint | null = null;

export function getIacBlueprint(config?: IacConfig): IacBlueprint {
  if (!_instance) _instance = new IacBlueprint(config);
  return _instance;
}

export function resetIacBlueprint(): void { _instance = null; }
