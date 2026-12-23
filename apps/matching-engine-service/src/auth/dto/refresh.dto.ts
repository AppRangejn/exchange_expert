import { ApiProperty } from '@nestjs/swagger';
import { IsJWT, MaxLength } from 'class-validator';

export class RefreshDto {
  @ApiProperty({ description: 'refreshToken from login, register or the last refresh' })
  @IsJWT()
  @MaxLength(1000)
  refreshToken: string;
}
