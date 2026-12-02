using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Situ.Infrastructure.Persistence;

#nullable disable

namespace Situ.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// A finished transmission stays on the wall for 30 days. The previous default was 60.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261202120000_LiveRecordingThirtyDays")]
    public partial class LiveRecordingThirtyDays : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                UPDATE system_settings
                SET value = '30'
                WHERE key = 'live.recording_retention_days'
                  AND value = '60';
                """);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                UPDATE system_settings
                SET value = '60'
                WHERE key = 'live.recording_retention_days'
                  AND value = '30';
                """);
        }
    }
}
