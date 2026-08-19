const IntakeService = require('./intake_service');

/**
 * Pipeline Service — Tablr Phase 1
 * Orchestrates restaurant URL intake and brand analysis.
 */
class PipelineService {
  constructor() {
    this.intakeService = new IntakeService();
  }

  /**
   * Execute pipeline: Intake → Research → niche mapping
   */
  async executePipeline(url, businessDescription, _submitter, options = {}) {
    const pipelineId = this._generatePipelineId();
    const startTime = Date.now();
    console.log(`Starting pipeline ${pipelineId} for URL: ${url}`);

    try {
      console.log(
        `[${pipelineId}] Processing restaurant intake with Gemini analysis...`,
      );
      const intakeResults = await this.intakeService.processIntake(
        url,
        businessDescription,
        {
          extract_depth: options.extract_depth || 'advanced',
          search_depth: options.search_depth || 'advanced',
          max_results: options.max_results || 10,
          days: options.days || 7,
        },
      );

      if (!intakeResults.success) {
        throw this._createError(503, 'Intake processing failed');
      }

      const duration = Date.now() - startTime;
      const pipelineResults = {
        success: true,
        pipelineId,
        data: {
          intake: intakeResults,
        },
        metadata: {
          url,
          businessDescription,
          niche: intakeResults.metadata.niche,
          nicheConfidence: intakeResults.metadata.nicheConfidence,
          executedAt: new Date().toISOString(),
          duration: `${duration}ms`,
        },
      };

      console.log(
        `[${pipelineId}] Pipeline completed successfully in ${duration}ms`,
      );
      return pipelineResults;
    } catch (error) {
      console.error(`[${pipelineId}] Pipeline failed: ${error.message}`);

      if (
        error.message.includes('rate limit') ||
        error.message.includes('429')
      ) {
        throw this._createError(
          503,
          `Pipeline halted - Rate limit exceeded: ${error.message}`,
        );
      }

      if (
        error.message.includes('API error') ||
        error.message.includes('401')
      ) {
        throw this._createError(
          503,
          `Pipeline halted - API authentication failed: ${error.message}`,
        );
      }

      throw this._createError(
        503,
        `Pipeline execution failed: ${error.message}`,
      );
    }
  }

  async executePipelineWithRetry(url, predicament, submitter, options = {}) {
    const maxRetries = options.maxRetries || 2;
    const retryDelay = options.retryDelay || 1000;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`Pipeline attempt ${attempt}/${maxRetries}`);
        return await this.executePipeline(url, predicament, submitter, options);
      } catch (error) {
        if (attempt === maxRetries) {
          throw error;
        }
        console.warn(
          `Attempt ${attempt} failed, retrying in ${retryDelay}ms...`,
        );
        await this._sleep(retryDelay);
      }
    }
  }

  async validatePipelineConfiguration() {
    try {
      const intakeValid = await this.intakeService.validateConfiguration();
      return {
        success: intakeValid,
        services: {
          intake: intakeValid,
        },
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      console.error('Pipeline configuration validation failed:', error.message);
      return {
        success: false,
        error: error.message,
        timestamp: new Date().toISOString(),
      };
    }
  }

  _generatePipelineId() {
    return `pipeline-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  _createError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.service = 'pipeline_service';
    return error;
  }
}

module.exports = PipelineService;
