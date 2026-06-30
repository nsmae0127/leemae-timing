FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build

WORKDIR /src

COPY global.json Directory.Build.props Timing.sln ./
COPY src/server/Timing.Contracts/Timing.Contracts.csproj src/server/Timing.Contracts/
COPY src/server/Timing.Server/Timing.Server.csproj src/server/Timing.Server/

RUN dotnet restore src/server/Timing.Server/Timing.Server.csproj

COPY src/server src/server
COPY src/client/public/data src/client/public/data

RUN dotnet publish src/server/Timing.Server/Timing.Server.csproj \
    --configuration Release \
    --no-restore \
    --output /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime

WORKDIR /app

ENV ASPNETCORE_URLS=http://0.0.0.0:8080
EXPOSE 8080

COPY --from=build /app/publish .

ENTRYPOINT ["dotnet", "Timing.Server.dll"]

